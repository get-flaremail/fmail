import {
    type AttachmentId,
    baseAddress,
    type Message,
    type MessageId,
    type ThreadDetail,
    type ThreadId,
    threadIdSchema,
} from '@flaremail/worker/contract'
import { useNavigate, useParams } from '@tanstack/react-router'
import Archive from 'lucide-react/icons/archive'
import ArrowLeft from 'lucide-react/icons/arrow-left'
import EllipsisVertical from 'lucide-react/icons/ellipsis-vertical'
import Inbox from 'lucide-react/icons/inbox'
import Mail from 'lucide-react/icons/mail'
import Star from 'lucide-react/icons/star'
import Trash2 from 'lucide-react/icons/trash-2'
import TriangleAlert from 'lucide-react/icons/triangle-alert'
import { useEffect, useRef, useState } from 'react'
import { IconButton, QuietButton } from '#ui/button.tsx'
import { ConfirmDialog } from '#ui/dialog.tsx'
import { Menu } from '#ui/menu.tsx'
import { ConversationReply } from '@/compose/reply.tsx'
import { startAnswer } from '@/compose/start.ts'
import { LabelPicker } from '@/labels/picker.tsx'
import { ConversationLabels } from '@/labels/tags.tsx'
import { MailError, problemOf } from '@/lib/connection.ts'
import { messageDate } from '@/lib/format.ts'
import { useBody, useThread } from '@/lib/queries.ts'
import { useThreadActions } from '@/mail/actions.ts'
import { Attachments } from '@/mail/attachments.tsx'
import { MailFrame } from '@/mail/mail-frame.tsx'
import { Original } from '@/mail/original.tsx'
import { PlainText } from '@/mail/plain-text.tsx'
import { isForward } from '@/mail/quotes.ts'
import { NotFound } from '@/mail/shell.tsx'
import { neighborOf, useShortcuts } from '@/mail/shortcuts.ts'

interface Person {
    name: string
    address: string
}

function nameOf(person: Person, ownAddress: string) {
    if (baseAddress(person.address) === ownAddress) return 'me'
    return person.name.trim() || person.address
}

function Avatar({ person }: { person: Person }) {
    let hash = 0
    for (const char of person.address) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 360
    const letter = (person.name.trim() || person.address).charAt(0).toUpperCase()
    return (
        <span
            aria-hidden={true}
            style={{ background: `hsl(${hash} 45% 42%)` }}
            className="grid size-10 shrink-0 place-items-center rounded-full font-semibold text-white"
        >
            {letter}
        </span>
    )
}

function Recipients({ message, ownAddress }: { message: Message; ownAddress: string }) {
    const everyone = [...message.to, ...message.cc]
    const people = (list: readonly Person[]) =>
        list.map((person) => (person.name ? `${person.name} <${person.address}>` : person.address))
    const rows: [string, string[]][] = [
        ['From', people([message.from])],
        ['To', people(message.to)],
        ['Cc', people(message.cc)],
        ['Bcc', people(message.bcc)],
        ['Reply to', people(message.replyTo)],
    ]
    return (
        <details className="group text-muted text-xs">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded hover:text-fg [&::-webkit-details-marker]:hidden">
                to {everyone.map((person) => nameOf(person, ownAddress)).join(', ') || 'nobody'}
                <span aria-hidden={true} className="group-open:rotate-180">
                    ▾
                </span>
            </summary>
            <dl className="mt-2 grid max-w-xl grid-cols-[5rem_1fr] gap-x-3 gap-y-1 rounded-lg border border-line p-3">
                {rows
                    .filter(([, values]) => values.length > 0)
                    .map(([name, values]) => (
                        <div key={name} className="contents">
                            <dt>{name}</dt>
                            <dd className="break-words text-fg">{values.join(', ')}</dd>
                        </div>
                    ))}
                <dt>Date</dt>
                <dd className="text-fg">{new Date(message.date).toLocaleString()}</dd>
                <dt>Subject</dt>
                <dd className="break-words text-fg">{message.subject || '(no subject)'}</dd>
            </dl>
        </details>
    )
}

function MessageBody({ message, fold }: { message: Message; fold: boolean }) {
    const body = useBody(message.id, true)
    if (!body.data) {
        return body.isError ? (
            <div role="alert" className="text-muted">
                {problemOf(body.error)}{' '}
                <QuietButton onClick={() => body.refetch()}>Try again</QuietButton>
            </div>
        ) : (
            <div
                role="status"
                aria-label="Loading"
                className="h-16 animate-pulse rounded-lg bg-sunken"
            />
        )
    }
    switch (body.data.kind) {
        case 'html':
            return (
                <MailFrame
                    html={body.data.html}
                    title={`Message from ${message.from.name || message.from.address}`}
                    fold={fold}
                />
            )
        case 'text':
            return <PlainText text={body.data.text} fold={fold} />
        case 'pending':
            return <p className="text-muted">The mailbox is still reading this message…</p>
        case 'failed':
            return (
                <p className="text-muted">
                    This message could not be read. Its original shows it as it arrived.
                </p>
            )
        default: {
            const exhaustive: never = body.data
            return exhaustive
        }
    }
}

function MessageCard({
    message,
    detail,
    open,
    toggle,
    loadedAt,
    reload,
}: {
    message: Message
    detail: ThreadDetail
    open: boolean
    toggle: () => void
    loadedAt: number
    reload: (id: AttachmentId) => Promise<Message['attachments'][number] | undefined>
}) {
    const [showOriginal, setShowOriginal] = useState(false)
    const ownAddress = detail.thread.ownAddress
    const sender = nameOf(message.from, ownAddress)
    if (!open) {
        return (
            <li className="border-line border-b">
                <button
                    type="button"
                    aria-expanded={false}
                    onClick={toggle}
                    className="flex w-full items-center gap-3 px-6 py-3 text-left hover:bg-hover"
                >
                    <Avatar person={message.from} />
                    <span className="w-48 shrink-0 truncate font-semibold">{sender}</span>
                    <span className="min-w-0 flex-1 truncate text-muted">{message.snippet}</span>
                    <time className="shrink-0 text-muted text-xs">{messageDate(message.date)}</time>
                </button>
            </li>
        )
    }
    return (
        <li className="border-line border-b px-6 py-4">
            <div className="flex items-start gap-3">
                <button
                    type="button"
                    aria-expanded={true}
                    onClick={toggle}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                    <Avatar person={message.from} />
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 wrap-anywhere">
                        <span className="font-semibold">{sender}</span>
                        {sender === message.from.address ? null : (
                            <span className="text-muted text-xs">{message.from.address}</span>
                        )}
                    </span>
                </button>
                <time
                    dateTime={new Date(message.date).toISOString()}
                    className="mt-1 shrink-0 text-muted text-xs"
                >
                    {messageDate(message.date)}
                </time>
                <Menu.Root>
                    <Menu.Trigger asChild={true}>
                        <IconButton label="More" size="small">
                            <EllipsisVertical size={16} />
                        </IconButton>
                    </Menu.Trigger>
                    <Menu.Content align="end">
                        <Menu.Item
                            onSelect={() => startAnswer({ detail, message, answer: 'reply' })}
                        >
                            Reply
                        </Menu.Item>
                        <Menu.Item onSelect={() => startAnswer({ detail, message, answer: 'all' })}>
                            Reply all
                        </Menu.Item>
                        <Menu.Item
                            onSelect={() => startAnswer({ detail, message, answer: 'forward' })}
                        >
                            Forward
                        </Menu.Item>
                        <Menu.Separator />
                        <Menu.Item onSelect={() => setShowOriginal(true)}>Show original</Menu.Item>
                    </Menu.Content>
                </Menu.Root>
            </div>
            <div className="mt-1 pl-[3.25rem] max-sm:pl-0">
                <Recipients message={message} ownAddress={ownAddress} />
                {message.auth?.dmarc === 'fail' ? (
                    <p
                        role="note"
                        className="mt-3 flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-warning"
                    >
                        <TriangleAlert size={16} className="mt-0.5 shrink-0" />
                        The domain of {message.from.address} did not confirm that it sent this
                        message. It may be forged.
                    </p>
                ) : null}
                <div className="mt-4">
                    <MessageBody message={message} fold={!isForward(detail.thread.subject)} />
                </div>
                <Attachments
                    files={message.attachments.filter((file) => !file.inline)}
                    loadedAt={loadedAt}
                    reload={reload}
                />
            </div>
            {showOriginal ? (
                <Original message={message} onClose={() => setShowOriginal(false)} />
            ) : null}
        </li>
    )
}

const CONVERSATION_KEYS = [
    'next',
    'previous',
    'archive',
    'trash',
    'star',
    'label',
    'reply',
    'replyAll',
    'forward',
    'back',
] as const

const ANSWERS = { reply: 'reply', replyAll: 'all', forward: 'forward' } as const

function Toolbar({
    detail,
    back,
    go,
}: {
    detail: ThreadDetail
    back: () => void
    go: (id: ThreadId) => void
}) {
    const act = useThreadActions()
    const [labelMenuOpen, setLabelMenuOpen] = useState(false)
    const { thread } = detail
    const thenBack = (action: 'archive' | 'inbox' | 'trash' | 'delete' | 'unread') => {
        act([thread], action)
        back()
    }
    useShortcuts(CONVERSATION_KEYS, (id) => {
        const latest = detail.messages.at(-1)
        switch (id) {
            case 'next':
            case 'previous': {
                const to = neighborOf(thread.id, id === 'next' ? 1 : -1)
                if (to) go(to)
                return
            }
            case 'archive':
                if (thread.mailbox === 'inbox') thenBack('archive')
                return
            case 'trash':
                if (thread.mailbox !== 'trash') thenBack('trash')
                return
            case 'star':
                act([thread], thread.starred ? 'unstar' : 'star')
                return
            case 'label':
                setLabelMenuOpen(true)
                return
            case 'reply':
            case 'replyAll':
            case 'forward':
                if (latest) startAnswer({ detail, message: latest, answer: ANSWERS[id] })
                return
            case 'back':
                back()
                return
            default: {
                const exhaustive: never = id
                return exhaustive
            }
        }
    })
    return (
        <div
            role="toolbar"
            aria-label="Actions on this conversation"
            className="flex h-12 shrink-0 items-center gap-1 border-line border-b px-2"
        >
            <IconButton label="Back to the list" onClick={back}>
                <ArrowLeft size={18} />
            </IconButton>
            {thread.mailbox === 'inbox' ? (
                <IconButton label="Archive" onClick={() => thenBack('archive')}>
                    <Archive size={18} />
                </IconButton>
            ) : (
                <IconButton label="Move to inbox" onClick={() => thenBack('inbox')}>
                    <Inbox size={18} />
                </IconButton>
            )}
            {thread.mailbox === 'trash' ? (
                <ConfirmDialog
                    opening={{
                        trigger: (
                            <IconButton label="Delete forever">
                                <Trash2 size={18} />
                            </IconButton>
                        ),
                    }}
                    title="Delete forever?"
                    text="Its messages and files are deleted from the mailbox. This cannot be undone."
                    confirm="Delete forever"
                    onConfirm={() => thenBack('delete')}
                />
            ) : (
                <IconButton label="Move to the trash" onClick={() => thenBack('trash')}>
                    <Trash2 size={18} />
                </IconButton>
            )}
            <IconButton label="Mark as unread" onClick={() => thenBack('unread')}>
                <Mail size={18} />
            </IconButton>
            <IconButton
                label={thread.starred ? 'Remove the star' : 'Star'}
                aria-pressed={thread.starred}
                onClick={() => act([thread], thread.starred ? 'unstar' : 'star')}
            >
                <Star size={18} className={thread.starred ? 'fill-primary text-primary' : ''} />
            </IconButton>
            <LabelPicker
                threads={[thread]}
                menu={{ open: labelMenuOpen, onOpenChange: setLabelMenuOpen }}
            />
        </div>
    )
}

function Messages({
    detail,
    loadedAt,
    reload,
}: {
    detail: ThreadDetail
    loadedAt: number
    reload: (id: AttachmentId) => Promise<Message['attachments'][number] | undefined>
}) {
    const [unreadAtOpen] = useState(
        () =>
            new Set(detail.messages.filter((message) => !message.read).map((message) => message.id))
    )
    const [toggled, setToggled] = useState<ReadonlySet<MessageId>>(new Set())
    const latest = detail.messages.at(-1)?.id
    const toggle = (id: MessageId) =>
        setToggled((current) => {
            const next = new Set(current)
            if (!next.delete(id)) next.add(id)
            return next
        })
    return (
        <article className="min-h-0 flex-1 overflow-y-auto pb-10">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-6 pt-5 pb-3">
                <h1 className="font-normal text-[22px] leading-snug">
                    {detail.thread.subject || '(no subject)'}
                </h1>
                <ConversationLabels thread={detail.thread} />
            </div>
            <ol aria-label="Messages">
                {detail.messages.map((message) => (
                    <MessageCard
                        key={message.id}
                        message={message}
                        detail={detail}
                        open={
                            (unreadAtOpen.has(message.id) || message.id === latest) !==
                            toggled.has(message.id)
                        }
                        toggle={() => toggle(message.id)}
                        loadedAt={loadedAt}
                        reload={reload}
                    />
                ))}
            </ol>
            <ConversationReply detail={detail} />
        </article>
    )
}

function Conversation({ id }: { id: ThreadId }) {
    const thread = useThread(id)
    const act = useThreadActions()
    const navigate = useNavigate()
    const { view, labelId } = useParams({ strict: false })
    const marked = useRef(false)
    const summary = thread.data?.thread

    const back = () => {
        if (view) navigate({ to: '/$view', params: { view }, search: true })
        else if (labelId) navigate({ to: '/label/$labelId', params: { labelId } })
        else navigate({ to: '/search', search: true })
    }
    const go = (threadId: ThreadId) => {
        if (view) navigate({ to: '/$view/$threadId', params: { view, threadId }, search: true })
        else if (labelId) {
            navigate({ to: '/label/$labelId/$threadId', params: { labelId, threadId } })
        } else navigate({ to: '/search/$threadId', params: { threadId }, search: true })
    }

    useEffect(() => {
        if (!summary || summary.unreadCount === 0 || marked.current) return
        marked.current = true
        act([summary], 'read')
    }, [summary, act])

    const subject = summary?.subject
    useEffect(() => {
        if (subject !== undefined) document.title = `${subject || '(no subject)'} - FMail`
    }, [subject])

    if (thread.data) {
        const reload = async (file: AttachmentId) => {
            const fresh = await thread.refetch()
            return fresh.data?.messages
                .flatMap((message) => message.attachments)
                .find((attachment) => attachment.id === file)
        }
        return (
            <>
                <Toolbar detail={thread.data} back={back} go={go} />
                <Messages detail={thread.data} loadedAt={thread.dataUpdatedAt} reload={reload} />
            </>
        )
    }
    if (thread.isError) {
        const gone = thread.error instanceof MailError && thread.error.status === 404
        return (
            <div role="alert" className="grid flex-1 place-content-center gap-3 p-8 text-center">
                <p className="text-muted">
                    {gone ? 'This conversation no longer exists.' : problemOf(thread.error)}
                </p>
                {gone ? (
                    <QuietButton onClick={back}>Back to the list</QuietButton>
                ) : (
                    <QuietButton onClick={() => thread.refetch()}>Try again</QuietButton>
                )}
            </div>
        )
    }
    return (
        <div
            role="status"
            aria-label="Loading"
            className="m-6 h-40 animate-pulse rounded-lg bg-sunken"
        />
    )
}

export function ConversationScreen() {
    const id = threadIdSchema.safeParse(useParams({ strict: false }).threadId)
    if (!id.success) return <NotFound />
    return <Conversation key={id.data} id={id.data} />
}
