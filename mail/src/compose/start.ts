import type { DraftId, Message, ThreadDetail, ThreadId } from '@flaremail/worker/contract'
import { create } from 'zustand'
import { showToast } from '#ui/toast.ts'
import {
    forwardContent,
    fromMailto,
    newContent,
    replyContent,
    type Sender,
} from '@/compose/content.ts'
import {
    composerOf,
    type Original,
    openComposer,
    type Place,
    placeComposer,
    useComposers,
} from '@/compose/store.ts'
import { mailbox, problemOf } from '@/lib/connection.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'

async function senderNow(): Promise<Sender> {
    const [me, settings] = await Promise.all([
        queryClient.ensureQueryData({
            queryKey: mailKeys.me,
            queryFn: mailbox.me,
            staleTime: 5 * 60_000,
            revalidateIfStale: true,
        }),
        queryClient
            .ensureQueryData({
                queryKey: mailKeys.settings,
                queryFn: mailbox.settings,
                staleTime: 5 * 60_000,
                revalidateIfStale: true,
                retry: false,
            })
            .catch(() => null),
    ])
    return {
        addresses: me.addresses,
        names: settings?.names ?? {},
        signatures: settings?.signatures ?? {},
        name: me.name,
    }
}

function bodyNow(message: Message) {
    return queryClient
        .ensureQueryData({
            queryKey: mailKeys.body(message.id),
            queryFn: () => mailbox.body(message.id),
            staleTime: Number.POSITIVE_INFINITY,
            retry: false,
        })
        .catch(() => undefined)
}

export async function startNew() {
    const sender = await senderNow()
    openComposer({ content: newContent({ sender }), place: { kind: 'window', minimized: false } })
}

export async function startFromMailto(href: string) {
    const link = fromMailto(href)
    const sender = await senderNow()
    const content = newContent({ sender, to: link.to, subject: link.subject, words: link.words })
    openComposer({
        content: { ...content, cc: link.cc },
        place: { kind: 'window', minimized: false },
    })
}

type Answer = 'reply' | 'all' | 'forward'

const useStarting = create<{ threads: readonly ThreadId[] }>(() => ({ threads: [] }))

export function useReplyStarting(threadId: ThreadId) {
    return useStarting((state) => state.threads.includes(threadId))
}

function hasReply(threadId: ThreadId) {
    return (
        useStarting.getState().threads.includes(threadId) ||
        useComposers
            .getState()
            .composers.some(
                (composer) =>
                    composer.place.kind === 'reply' &&
                    composer.place.threadId === threadId &&
                    composer.state.kind !== 'closing' &&
                    composer.state.kind !== 'discarding'
            )
    )
}

export async function startAnswer(input: {
    detail: ThreadDetail
    message: Message
    answer: Answer
}) {
    const { detail, message, answer } = input
    const threadId = detail.thread.id
    if (hasReply(threadId)) return
    useStarting.setState((state) => ({ threads: [...state.threads, threadId] }))
    try {
        const [sender, body] = await Promise.all([senderNow(), bodyNow(message)])
        const content =
            answer === 'forward'
                ? forwardContent({ sender, thread: detail.thread, message, body })
                : replyContent({
                      sender,
                      thread: detail.thread,
                      message,
                      body,
                      all: answer === 'all',
                  })
        openComposer({
            content,
            place: { kind: 'reply', threadId },
            originals:
                answer === 'forward'
                    ? message.attachments
                          .filter((attachment) => !attachment.inline)
                          .map(({ id, filename, mimeType, size }) => ({
                              id,
                              filename,
                              mimeType,
                              size,
                          }))
                    : [],
        })
    } finally {
        useStarting.setState((state) => ({
            threads: state.threads.filter((each) => each !== threadId),
        }))
    }
}

export async function openDraft(id: DraftId, place: Place = { kind: 'window', minimized: false }) {
    if (composerOf(id)) {
        placeComposer(id, place)
        return
    }
    try {
        const draft = await mailbox.draft(id)
        const { context } = draft.content
        let originals: Original[] = []
        if (context.kind === 'forward' && draft.threadId) {
            const threadId = draft.threadId
            const detail = await queryClient
                .fetchQuery({
                    queryKey: mailKeys.thread(threadId),
                    queryFn: () => mailbox.thread(threadId),
                })
                .catch(() => null)
            originals = (
                detail?.messages.find((message) => message.id === context.messageId)?.attachments ??
                []
            )
                .filter((attachment) => !attachment.inline)
                .map(({ id: attachmentId, filename, mimeType, size }) => ({
                    id: attachmentId,
                    filename,
                    mimeType,
                    size,
                }))
        }
        openComposer({
            id: draft.id,
            rev: draft.rev,
            visibility: draft.visibility,
            author: draft.author,
            content: draft.content,
            place,
            originals,
        })
    } catch (error) {
        showToast(`Could not open the draft. ${error instanceof Error ? problemOf(error) : ''}`)
        queryClient.invalidateQueries({ queryKey: mailKeys.drafts })
    }
}
