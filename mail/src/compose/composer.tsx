import { type DraftContent, draftVisibilitySchema } from '@flaremail/worker/contract'
import ChevronDown from 'lucide-react/icons/chevron-down'
import Lock from 'lucide-react/icons/lock'
import TextIcon from 'lucide-react/icons/text'
import Trash2 from 'lucide-react/icons/trash-2'
import Users from 'lucide-react/icons/users'
import { lazy, type ReactNode, Suspense, useState } from 'react'
import { IconButton, PrimaryButton, QuietButton } from '#ui/button.tsx'
import { ConfirmDialog } from '#ui/dialog.tsx'
import { linesToHtml, type Sender, switchFrom } from '@/compose/content.ts'
import { AttachButton, ComposerFiles } from '@/compose/files.tsx'
import { RecipientField } from '@/compose/recipients.tsx'
import { notReady, send } from '@/compose/send.ts'
import {
    attachFiles,
    type Composer,
    changeContent,
    changeTyping,
    changeVisibility,
    discardComposer,
    keepMine,
    type RecipientFieldName,
    removeComposer,
    replaceContent,
    takeTheirs,
    useUploads,
} from '@/compose/store.ts'
import { sharedBy } from '@/lib/format.ts'
import { useMailSettings, useMe, useRefusedRecipients } from '@/lib/queries.ts'

const MailEditor = lazy(() => import('@/compose/editor.tsx'))

const focusOnMount = (input: HTMLInputElement | null) => input?.focus()

const RECIPIENTS_SCREEN = `${import.meta.env.SETUP_URL}/recipients`

function Note({
    tone,
    text,
    children,
}: {
    tone: 'warning' | 'danger'
    text: string
    children?: ReactNode
}) {
    return (
        <div
            role={tone === 'danger' ? 'alert' : 'status'}
            className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm ${tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning'}`}
        >
            <span className="min-w-0 flex-1">{text}</span>
            {children}
        </div>
    )
}

function Notes({ composer }: { composer: Composer }) {
    const { state, problem } = composer
    if (state.kind === 'conflict') {
        return state.theirs ? (
            <Note tone="warning" text="This draft changed on another device.">
                <QuietButton className="h-8 px-3" onClick={() => keepMine(composer.id)}>
                    Keep this version
                </QuietButton>
                <QuietButton className="h-8 px-3" onClick={() => takeTheirs(composer.id)}>
                    Use the other version
                </QuietButton>
            </Note>
        ) : (
            <Note
                tone="warning"
                text={
                    composer.author.kind === 'me'
                        ? 'This draft was sent or deleted on another device.'
                        : 'This draft was sent or deleted, or it is no longer shared with you.'
                }
            >
                <QuietButton className="h-8 px-3" onClick={() => keepMine(composer.id)}>
                    Keep writing it
                </QuietButton>
                <QuietButton className="h-8 px-3" onClick={() => removeComposer(composer.id)}>
                    Close
                </QuietButton>
            </Note>
        )
    }
    if (problem) {
        const [first] = problem.refused
        return (
            <Note tone="danger" text={problem.message}>
                {first ? (
                    <a
                        href={`${RECIPIENTS_SCREEN}?address=${encodeURIComponent(first)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold underline"
                    >
                        Verify in the setup app
                    </a>
                ) : null}
            </Note>
        )
    }
    if (state.kind === 'editing' && state.save.kind === 'failed') {
        return (
            <Note
                tone="warning"
                text={`Not saved to the mailbox yet. ${state.save.problem} This tab keeps the draft until it can.`}
            />
        )
    }
    return null
}

function saveText(composer: Composer) {
    if (composer.state.kind !== 'editing') return ''
    switch (composer.state.save.kind) {
        case 'saved':
            return composer.rev > 0 ? 'Draft saved' : ''
        case 'unsaved':
            return 'Saving…'
        case 'failed':
            return 'Not saved'
        default: {
            const exhaustive: never = composer.state.save
            return exhaustive
        }
    }
}

function PlainSwitch({ composer }: { composer: Composer }) {
    const [asking, setAsking] = useState(false)
    const { content } = composer
    if (content.html === null) {
        return (
            <IconButton
                label="Rich text"
                aria-pressed={true}
                onClick={() => changeContent(composer.id, { html: linesToHtml(content.text) })}
            >
                <TextIcon size={18} />
            </IconButton>
        )
    }
    return (
        <>
            <IconButton label="Plain text" aria-pressed={false} onClick={() => setAsking(true)}>
                <TextIcon size={18} />
            </IconButton>
            <ConfirmDialog
                opening={{ open: asking, onOpenChange: setAsking }}
                title="Turn into plain text?"
                text="The formatting and the images in the text are removed. Attached files stay."
                confirm="Plain text"
                onConfirm={() => changeContent(composer.id, { html: null })}
            />
        </>
    )
}

function Sharing({ composer }: { composer: Composer }) {
    const { author, visibility, content } = composer
    if (author.kind !== 'me') {
        return (
            <span className="ml-2 flex min-w-0 items-center gap-1 text-muted text-xs">
                <Users size={14} aria-hidden={true} className="shrink-0" />
                <span className="truncate">{sharedBy(author)}</span>
            </span>
        )
    }
    const everyone = `Everyone with ${content.from.address}`
    return (
        <span
            title={
                visibility === 'public'
                    ? `${everyone} can see and change this draft`
                    : 'Only you can see this draft'
            }
            className="relative ml-1 flex h-8 shrink-0 items-center gap-1 rounded px-1 text-muted text-xs hover:bg-hover has-focus-visible:outline-2 has-focus-visible:outline-primary"
        >
            {visibility === 'public' ? (
                <Users size={14} aria-hidden={true} />
            ) : (
                <Lock size={14} aria-hidden={true} />
            )}
            <span aria-hidden={true} className="hidden sm:inline">
                {visibility === 'public' ? 'Shared' : 'Only me'}
            </span>
            <ChevronDown size={14} aria-hidden={true} />
            <select
                aria-label="Who sees this draft"
                value={visibility}
                onChange={(event) => {
                    const next = draftVisibilitySchema.safeParse(event.target.value)
                    if (next.success) changeVisibility(composer.id, next.data)
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
            >
                <option value="personal">Only me</option>
                <option value="public">{everyone}</option>
            </select>
        </span>
    )
}

function Body({ composer }: { composer: Composer }) {
    const { content } = composer
    if (content.html === null) {
        return (
            <textarea
                aria-label="Message"
                value={content.text}
                onChange={(event) => changeContent(composer.id, { text: event.target.value })}
                className="min-h-40 flex-1 resize-none bg-transparent px-4 py-3 outline-none"
            />
        )
    }
    return (
        <Suspense fallback={<div className="min-h-40 flex-1" />}>
            <MailEditor
                key={`${composer.id}:${composer.version}`}
                composer={composer.id}
                html={content.html}
                focus={content.context.kind === 'reply' && content.to.length > 0 ? 'start' : 'none'}
            />
        </Suspense>
    )
}

export function ComposerForm({ composer }: { composer: Composer }) {
    const me = useMe()
    const settings = useMailSettings()
    const refused = useRefusedRecipients()
    const uploads = useUploads((state) => state.uploads)
    const { content, typing } = composer
    const [opened, setOpened] = useState({ cc: false, bcc: false })
    const copies = {
        cc: opened.cc || content.cc.length > 0 || typing.cc !== '',
        bcc: opened.bcc || content.bcc.length > 0 || typing.bcc !== '',
    }
    const marked = new Set(
        [...(refused.data ?? []), ...(composer.problem?.refused ?? [])].map((address) =>
            address.toLowerCase()
        )
    )
    const sender: Sender = {
        addresses: me.data?.addresses ?? [],
        names: settings.data?.names ?? {},
        signatures: settings.data?.signatures ?? {},
        name: me.data?.name ?? '',
    }
    const change = (patch: Partial<DraftContent>) => changeContent(composer.id, patch)
    const reason = notReady(composer, uploads)
    const submit = (form: HTMLFormElement) => {
        const unfinished = send(composer.id)
        if (unfinished) form.querySelector<HTMLInputElement>(`input[name="${unfinished}"]`)?.focus()
    }
    const fieldProps = (field: RecipientFieldName) => ({
        field,
        people: content[field],
        onChange: (people: DraftContent['to']) => change({ [field]: people }),
        text: typing[field],
        onTextChange: (text: string) => changeTyping(composer.id, field, text),
        refused: marked,
    })
    return (
        <form
            aria-label={content.subject || 'New message'}
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
                event.preventDefault()
                submit(event.currentTarget)
            }}
            onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault()
                    submit(event.currentTarget)
                }
            }}
            onDragOver={(event) => {
                if (event.dataTransfer.types.includes('Files')) event.preventDefault()
            }}
            onDrop={(event) => {
                if (event.defaultPrevented) return
                event.preventDefault()
                attachFiles(composer.id, event.dataTransfer.files)
            }}
        >
            <Notes composer={composer} />
            {sender.addresses.length > 1 ? (
                <div className="flex items-center gap-2 border-line border-b px-4 py-1.5">
                    <span className="w-8 text-muted text-sm">From</span>
                    <select
                        aria-label="From"
                        value={content.from.address}
                        onChange={(event) =>
                            replaceContent(
                                composer.id,
                                switchFrom(content, sender, event.target.value)
                            )
                        }
                        className="h-8 min-w-0 flex-1 bg-transparent outline-none"
                    >
                        {sender.addresses.map((address) => (
                            <option key={address} value={address}>
                                {sender.names[address] || sender.name
                                    ? `${sender.names[address] || sender.name} <${address}>`
                                    : address}
                            </option>
                        ))}
                    </select>
                </div>
            ) : null}
            <RecipientField
                {...fieldProps('to')}
                inputRef={content.to.length === 0 ? focusOnMount : undefined}
                after={
                    <div className="flex shrink-0 gap-1 pt-1">
                        {copies.cc ? null : (
                            <button
                                type="button"
                                onClick={() => setOpened({ ...opened, cc: true })}
                                className="rounded px-1.5 py-0.5 text-muted text-sm hover:bg-hover"
                            >
                                Cc
                            </button>
                        )}
                        {copies.bcc ? null : (
                            <button
                                type="button"
                                onClick={() => setOpened({ ...opened, bcc: true })}
                                className="rounded px-1.5 py-0.5 text-muted text-sm hover:bg-hover"
                            >
                                Bcc
                            </button>
                        )}
                    </div>
                }
            />
            {copies.cc ? <RecipientField {...fieldProps('cc')} /> : null}
            {copies.bcc ? <RecipientField {...fieldProps('bcc')} /> : null}
            <input
                aria-label="Subject"
                placeholder="Subject"
                value={content.subject}
                onChange={(event) => change({ subject: event.target.value })}
                className="h-10 shrink-0 border-line border-b bg-transparent px-4 outline-none"
            />
            <Body composer={composer} />
            <ComposerFiles composer={composer} />
            <footer className="flex shrink-0 items-center gap-1 border-line border-t px-3 py-2">
                <PrimaryButton
                    type="submit"
                    disabled={reason !== null}
                    title={reason ?? 'Send (Ctrl+Enter)'}
                >
                    Send
                </PrimaryButton>
                <AttachButton composer={composer} />
                <PlainSwitch composer={composer} />
                <Sharing composer={composer} />
                <span role="status" className="ml-2 truncate text-muted text-xs">
                    {saveText(composer)}
                </span>
                <div className="flex-1" />
                <IconButton label="Discard draft" onClick={() => discardComposer(composer.id)}>
                    <Trash2 size={18} />
                </IconButton>
            </footer>
        </form>
    )
}
