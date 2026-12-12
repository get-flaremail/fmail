import type { DraftContent, DraftId, SendRequest, ThreadId } from '@flaremail/worker/contract'
import { OfflineError } from '@flaremail/worker/setup/http'
import { showToast } from '#ui/toast.ts'
import { withAddresses } from '@/compose/content.ts'
import {
    type Composer,
    changeContent,
    changeTyping,
    composerOf,
    queued,
    RECIPIENT_FIELDS,
    type RecipientFieldName,
    removeComposer,
    type SendProblem,
    saveNow,
    toConflict,
    type Upload,
    update,
    useUploads,
} from '@/compose/store.ts'
import { MailError, type MailErrorCode, mailbox } from '@/lib/connection.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'
import { router } from '@/router.tsx'

const UNDO_MS = 5000

const SEND_ERRORS: Partial<Record<MailErrorCode, string>> = {
    recipient_suppressed:
        'Cloudflare does not send to one of the recipients, because earlier mail to that address bounced or was reported as spam.',
    daily_limit:
        "Cloudflare's sending quota for today is used up. The draft is saved, so you can send it tomorrow.",
    rate_limited: 'Many messages were sent in a short time. Wait a minute, then send again.',
    message_too_large:
        'Sent mail can be at most 25 MB, and files grow by about a third when they are sent. Remove a file.',
    too_many_attachments: 'A message can have at most 32 files.',
    sender_not_ready:
        'Sending from this address is not set up yet. Check Email Sending for its domain in the Cloudflare dashboard.',
    sending_paused:
        'Cloudflare paused sending for this account. Check Email Sending in the Cloudflare dashboard.',
    send_in_progress: 'This message is being sent already. Wait a moment, then try again.',
    upload_missing:
        'A file of this message is no longer on the mailbox. Remove it and attach it again.',
    not_found: 'The original message no longer exists, so this cannot be sent as a reply.',
}

function problemOf(error: unknown, saved: boolean): SendProblem {
    if (error instanceof MailError && error.code === 'recipient_not_verified') {
        const refused = [...error.recipients]
        return {
            message: `Cloudflare's free plan sends only to verified addresses, and ${refused.join(', ') || 'a recipient'} is not verified yet. Verify it in the setup app, then send again.`,
            refused,
        }
    }
    if (error instanceof OfflineError) {
        return {
            message: saved
                ? `${error.message} The draft is saved, so you can send it later.`
                : `${error.message} This tab keeps the draft until the mailbox can save it.`,
            refused: [],
        }
    }
    if (error instanceof MailError) {
        return { message: SEND_ERRORS[error.code] ?? error.message, refused: [] }
    }
    return { message: 'The message could not be sent.', refused: [] }
}

export function notReady(composer: Composer, uploads: readonly Upload[]) {
    if (composer.state.kind === 'conflict') return 'Choose which version to keep'
    const { to, cc, bcc } = composer.content
    const typed = RECIPIENT_FIELDS.some((field) => composer.typing[field].trim() !== '')
    if (to.length + cc.length + bcc.length === 0 && !typed) return 'Add a recipient'
    const own = uploads.filter((upload) => upload.composer === composer.id)
    if (own.some((upload) => upload.problem !== null)) return 'Remove the file that did not upload'
    if (own.length > 0) return 'Files are still uploading'
    return null
}

function requestOf(composer: Composer): SendRequest {
    const { content } = composer
    return {
        idempotencyKey: composer.id,
        from: content.from,
        to: content.to,
        cc: content.cc,
        bcc: content.bcc,
        subject: content.subject,
        text: content.text,
        ...(content.html === null ? {} : { html: content.html }),
        uploads: content.files.map((file) => ({
            id: file.id,
            filename: file.filename,
            mimeType: file.mimeType,
            ...(file.inline ? { inline: true } : {}),
        })),
        context: content.context,
        draftRev: composer.rev,
    }
}

function reopen(id: DraftId, problem: SendProblem | null) {
    update(id, (composer) =>
        composer.state.kind === 'sending'
            ? {
                  ...composer,
                  state: { kind: 'editing', save: composer.state.save },
                  problem,
                  place:
                      composer.place.kind === 'reply' && problem === null
                          ? composer.place
                          : { kind: 'window', minimized: false },
              }
            : composer
    )
}

function openSent(threadId: ThreadId) {
    return router.navigate({ to: '/$view/$threadId', params: { view: 'sent', threadId } })
}

async function deliver(id: DraftId) {
    const composer = composerOf(id)
    if (composer?.state.kind !== 'sending') return
    showToast('Sending…')
    try {
        const sent = await mailbox.send(requestOf(composer))
        removeComposer(id)
        showToast('Message sent.', {
            label: 'View message',
            run: () => openSent(sent.threadId),
        })
        for (const key of [
            mailKeys.lists,
            mailKeys.threads,
            mailKeys.status,
            mailKeys.drafts,
            mailKeys.contacts,
        ]) {
            queryClient.invalidateQueries({ queryKey: key })
        }
    } catch (error) {
        if (error instanceof MailError && error.code === 'draft_changed') {
            toConflict(id, await mailbox.draft(id).catch(() => null))
            return
        }
        const problem = problemOf(error, composer.state.save.kind === 'saved')
        reopen(id, problem)
        showToast('The message was not sent.')
        if (problem.refused.length > 0)
            queryClient.invalidateQueries({ queryKey: mailKeys.refused })
    }
}

function takeTyped(composer: Composer) {
    let unfinished: RecipientFieldName | null = null
    for (const field of RECIPIENT_FIELDS) {
        const typed = composer.typing[field]
        if (!typed.trim()) continue
        const { added, rest } = withAddresses(composer.content[field], [typed])
        if (added.length > 0) {
            const change: Partial<DraftContent> = {}
            change[field] = [...composer.content[field], ...added]
            changeContent(composer.id, change)
        }
        changeTyping(composer.id, field, rest)
        if (rest && !unfinished) unfinished = field
    }
    return unfinished
}

export function send(id: DraftId): RecipientFieldName | null {
    const typed = composerOf(id)
    if (typed?.state.kind !== 'editing') return null
    const unfinished = takeTyped(typed)
    if (unfinished) return unfinished
    const composer = composerOf(id)
    if (composer?.state.kind !== 'editing' || notReady(composer, useUploads.getState().uploads)) {
        return null
    }
    const { save } = composer.state
    update(id, (current) => ({ ...current, state: { kind: 'sending', save }, problem: null }))
    saveNow(id)
    const waiting = setTimeout(() => queued(id, () => deliver(id)), UNDO_MS)
    showToast('Sending…', {
        label: 'Undo',
        run: () => {
            clearTimeout(waiting)
            reopen(id, null)
        },
    })
    return null
}
