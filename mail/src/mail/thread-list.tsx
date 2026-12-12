import {
    type Label,
    labelIdSchema,
    type ThreadAction,
    type ThreadId,
    type ThreadSummary,
    type View,
    viewSchema,
} from '@flaremail/worker/contract'
import { MAX_CONDITIONS, readSearch } from '@flaremail/worker/search'
import { hashKey } from '@tanstack/react-query'
import { Link, Outlet, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import Archive from 'lucide-react/icons/archive'
import ChevronDown from 'lucide-react/icons/chevron-down'
import ChevronLeft from 'lucide-react/icons/chevron-left'
import ChevronRight from 'lucide-react/icons/chevron-right'
import EllipsisVertical from 'lucide-react/icons/ellipsis-vertical'
import Inbox from 'lucide-react/icons/inbox'
import Mail from 'lucide-react/icons/mail'
import MailOpen from 'lucide-react/icons/mail-open'
import Paperclip from 'lucide-react/icons/paperclip'
import RotateCw from 'lucide-react/icons/rotate-cw'
import Star from 'lucide-react/icons/star'
import Trash2 from 'lucide-react/icons/trash-2'
import X from 'lucide-react/icons/x'
import { Activity, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconButton, QuietButton } from '#ui/button.tsx'
import { ConfirmDialog } from '#ui/dialog.tsx'
import { Menu } from '#ui/menu.tsx'
import { LabelPicker } from '@/labels/picker.tsx'
import { LabelTags } from '@/labels/tags.tsx'
import { MailError, problemOf, type ThreadListQuery } from '@/lib/connection.ts'
import { exactDate, listDate, names } from '@/lib/format.ts'
import { useLabels, useMe, useStatus, useThreadPage } from '@/lib/queries.ts'
import { useEmptyTrash, useThreadActions } from '@/mail/actions.ts'
import { NotFound } from '@/mail/shell.tsx'
import { showListOrder, useShortcuts } from '@/mail/shortcuts.ts'
import { FirstAddress } from '@/settings/addresses.tsx'

const PAGE_SIZE = 50

type Act = (threads: readonly ThreadSummary[], action: ThreadAction) => void

const TITLES: Record<View, string> = {
    inbox: 'Inbox',
    starred: 'Starred',
    sent: 'Sent',
    archive: 'Archive',
    trash: 'Trash',
    other: 'Other addresses',
}

const EMPTY: Record<View, string> = {
    inbox: 'Your inbox is empty.',
    starred: 'No starred conversations.',
    sent: 'No sent mail.',
    archive: 'No archived conversations.',
    trash: 'The trash is empty.',
    other: 'No mail for other addresses.',
}

function emptyText(query: ThreadListQuery) {
    switch (query.kind) {
        case 'search':
            return query.text.trim()
                ? `No conversations match “${query.text.trim()}”.`
                : 'Type words to search your mail.'
        case 'label':
            return 'No conversations have this label.'
        case 'view':
            if (query.unread) return 'No unread conversations.'
            if (query.address) return `No conversations for ${query.address}.`
            return EMPTY[query.view]
        default: {
            const exhaustive: never = query
            return exhaustive
        }
    }
}

const SELECTIONS: readonly { label: string; matches: (thread: ThreadSummary) => boolean }[] = [
    { label: 'All', matches: () => true },
    { label: 'None', matches: () => false },
    { label: 'Read', matches: (thread) => thread.unreadCount === 0 },
    { label: 'Unread', matches: (thread) => thread.unreadCount > 0 },
    { label: 'Starred', matches: (thread) => thread.starred },
    { label: 'Not starred', matches: (thread) => !thread.starred },
]

const KEEPS_SELECTION: ReadonlySet<ThreadAction> = new Set(['read', 'unread', 'star', 'unstar'])

const LOADING = (
    <div role="status" aria-label="Loading" className="min-h-0 flex-1 overflow-hidden">
        {Array.from({ length: 10 }, (_, index) => (
            <div key={index} className="h-10 animate-pulse border-line border-b bg-row-read" />
        ))}
    </div>
)

function SelectAll({
    threads,
    chosen,
    select,
}: {
    threads: readonly ThreadSummary[]
    chosen: readonly ThreadSummary[]
    select: (threads: readonly ThreadSummary[]) => void
}) {
    const all = threads.length > 0 && chosen.length === threads.length
    return (
        <div className="flex items-center rounded-md hover:bg-hover">
            <input
                type="checkbox"
                aria-label="Select all on this page"
                checked={all}
                disabled={threads.length === 0}
                ref={(node) => {
                    if (node) node.indeterminate = chosen.length > 0 && !all
                }}
                onChange={() => select(chosen.length > 0 ? [] : threads)}
                className="ml-2 size-4 accent-primary"
            />
            <Menu.Root>
                <Menu.Trigger asChild={true}>
                    <button
                        type="button"
                        aria-label="Select"
                        className="grid h-8 w-5 place-items-center text-muted"
                    >
                        <ChevronDown size={14} />
                    </button>
                </Menu.Trigger>
                <Menu.Content align="start" className="min-w-40">
                    {SELECTIONS.map(({ label, matches }) => (
                        <Menu.Item key={label} onSelect={() => select(threads.filter(matches))}>
                            {label}
                        </Menu.Item>
                    ))}
                </Menu.Content>
            </Menu.Root>
        </div>
    )
}

function DeleteForever({
    threads,
    act,
    place,
}: {
    threads: readonly ThreadSummary[]
    act: Act
    place: 'row' | 'toolbar'
}) {
    return (
        <ConfirmDialog
            opening={{
                trigger: (
                    <IconButton label="Delete forever" size={place === 'row' ? 'small' : 'normal'}>
                        <Trash2 size={place === 'row' ? 16 : 18} />
                    </IconButton>
                ),
            }}
            title={
                threads.length === 1
                    ? 'Delete forever?'
                    : `Delete ${threads.length} conversations forever?`
            }
            text="Their messages and files are deleted from the mailbox. This cannot be undone."
            confirm="Delete forever"
            onConfirm={() => act(threads, 'delete')}
        />
    )
}

function SelectionActions({
    chosen,
    act,
    labelMenu,
}: {
    chosen: readonly ThreadSummary[]
    act: Act
    labelMenu: { open: boolean; onOpenChange: (open: boolean) => void }
}) {
    const outOfInbox = chosen.every((thread) => thread.mailbox !== 'inbox')
    const inTrash = chosen.every((thread) => thread.mailbox === 'trash')
    return (
        <>
            {outOfInbox ? (
                <IconButton label="Move to inbox" onClick={() => act(chosen, 'inbox')}>
                    <Inbox size={18} />
                </IconButton>
            ) : (
                <IconButton label="Archive" onClick={() => act(chosen, 'archive')}>
                    <Archive size={18} />
                </IconButton>
            )}
            {inTrash ? (
                <DeleteForever threads={chosen} act={act} place="toolbar" />
            ) : (
                <IconButton label="Move to the trash" onClick={() => act(chosen, 'trash')}>
                    <Trash2 size={18} />
                </IconButton>
            )}
            {chosen.some((thread) => thread.unreadCount > 0) ? (
                <IconButton label="Mark as read" onClick={() => act(chosen, 'read')}>
                    <MailOpen size={18} />
                </IconButton>
            ) : (
                <IconButton label="Mark as unread" onClick={() => act(chosen, 'unread')}>
                    <Mail size={18} />
                </IconButton>
            )}
            <LabelPicker threads={chosen} menu={labelMenu} />
            <Menu.Root>
                <Menu.Trigger asChild={true}>
                    <IconButton label="More">
                        <EllipsisVertical size={18} />
                    </IconButton>
                </Menu.Trigger>
                <Menu.Content align="start">
                    <Menu.Item onSelect={() => act(chosen, 'read')}>Mark as read</Menu.Item>
                    <Menu.Item onSelect={() => act(chosen, 'unread')}>Mark as unread</Menu.Item>
                    <Menu.Separator />
                    <Menu.Item onSelect={() => act(chosen, 'star')}>Add a star</Menu.Item>
                    <Menu.Item onSelect={() => act(chosen, 'unstar')}>Remove the star</Menu.Item>
                </Menu.Content>
            </Menu.Root>
        </>
    )
}

const CHIP = 'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs'

function InboxFilters({ address, unread }: { address: string | null; unread: boolean }) {
    const navigate = useNavigate()
    return (
        <div className="ml-2 flex items-center gap-2">
            <button
                type="button"
                aria-pressed={unread}
                className={`${CHIP} ${unread ? 'border-transparent bg-primary-soft font-semibold text-accent' : 'border-line-strong text-muted hover:bg-hover'}`}
                onClick={() =>
                    navigate({
                        to: '/$view',
                        params: { view: 'inbox' },
                        search: {
                            address: address ?? undefined,
                            unread: unread ? undefined : true,
                        },
                    })
                }
            >
                Unread
            </button>
            {address ? (
                <span className={`${CHIP} border-transparent bg-primary-soft text-accent`}>
                    {address}
                    <button
                        type="button"
                        aria-label={`Show every address, not only ${address}`}
                        className="-mr-1.5 grid size-5 place-items-center rounded-full hover:bg-hover"
                        onClick={() =>
                            navigate({
                                to: '/$view',
                                params: { view: 'inbox' },
                                search: { unread: unread ? true : undefined },
                            })
                        }
                    >
                        <X size={12} />
                    </button>
                </span>
            ) : null}
        </div>
    )
}

const ROW_LINK =
    'flex h-full min-w-0 flex-1 items-center outline-offset-[-2px] max-md:grid max-md:grid-cols-[1fr_auto] max-md:py-2'

function ConversationLink({
    query,
    thread,
    children,
}: {
    query: ThreadListQuery
    thread: ThreadSummary
    children: ReactNode
}) {
    switch (query.kind) {
        case 'view':
            return (
                <Link
                    to="/$view/$threadId"
                    params={{ view: query.view, threadId: thread.id }}
                    search={true}
                    className={ROW_LINK}
                >
                    {children}
                </Link>
            )
        case 'label':
            return (
                <Link
                    to="/label/$labelId/$threadId"
                    params={{ labelId: query.label, threadId: thread.id }}
                    className={ROW_LINK}
                >
                    {children}
                </Link>
            )
        case 'search':
            return (
                <Link
                    to="/search/$threadId"
                    params={{ threadId: thread.id }}
                    search={true}
                    className={ROW_LINK}
                >
                    {children}
                </Link>
            )
        default: {
            const exhaustive: never = query
            return exhaustive
        }
    }
}

function rowTone(selected: boolean, unread: boolean) {
    if (selected) return 'bg-selected'
    return unread ? 'bg-row-unread' : 'bg-row-read'
}

function ThreadRow({
    thread,
    query,
    labels,
    selected,
    toggle,
    act,
}: {
    thread: ThreadSummary
    query: ThreadListQuery
    labels: readonly Label[]
    selected: boolean
    toggle: () => void
    act: Act
}) {
    const unread = thread.unreadCount > 0
    const subject = thread.subject || '(no subject)'
    const sent = query.kind === 'view' && query.view === 'sent'
    const people = sent ? `To: ${names(thread.sentTo)}` : names(thread.participants)
    return (
        <li
            data-thread={thread.id}
            className={`group relative flex h-10 items-center border-line border-b pr-4 pl-1 max-md:h-auto max-md:pr-2 hover:z-10 hover:shadow-[0_1px_3px_rgb(0_0_0/0.18)] ${rowTone(selected, unread)} ${unread ? 'font-semibold' : ''}`}
        >
            <input
                type="checkbox"
                aria-label={`Select ${subject}`}
                checked={selected}
                onChange={toggle}
                className="mx-2.5 size-4 shrink-0 accent-primary"
            />
            <button
                type="button"
                aria-label={thread.starred ? `Remove the star from ${subject}` : `Star ${subject}`}
                aria-pressed={thread.starred}
                onClick={() => act([thread], thread.starred ? 'unstar' : 'star')}
                className="mr-2 grid size-8 shrink-0 place-items-center rounded-full hover:bg-hover"
            >
                <Star
                    size={16}
                    className={thread.starred ? 'fill-primary text-primary' : 'text-faint'}
                />
            </button>
            <ConversationLink query={query} thread={thread}>
                {unread ? <span className="sr-only">Unread</span> : null}
                <span className="w-52 shrink-0 truncate pr-4 max-md:w-auto">
                    {people}
                    {thread.messageCount > 1 ? (
                        <span className="ml-1.5 font-normal text-muted text-xs">
                            {thread.messageCount}
                        </span>
                    ) : null}
                </span>
                <span className="min-w-0 flex-1 truncate max-md:col-span-2 max-md:row-start-2">
                    <LabelTags
                        ids={thread.labels}
                        labels={labels}
                        except={query.kind === 'label' ? query.label : null}
                    />
                    {subject}
                    {thread.snippet ? (
                        <span className="font-normal text-muted"> – {thread.snippet}</span>
                    ) : null}
                </span>
                {thread.hasAttachments ? (
                    <Paperclip size={14} className="ml-2 shrink-0 text-muted max-md:hidden" />
                ) : null}
                <time
                    dateTime={new Date(thread.latestAt).toISOString()}
                    title={exactDate(thread.latestAt)}
                    className={`w-24 shrink-0 text-right text-xs group-focus-within:hidden group-hover:hidden max-md:w-auto max-md:pl-2 ${unread ? 'text-fg' : 'text-muted'}`}
                >
                    {listDate(thread.latestAt)}
                </time>
            </ConversationLink>
            <div className="hidden w-24 shrink-0 justify-end group-focus-within:flex group-hover:flex">
                {thread.mailbox === 'inbox' ? (
                    <IconButton
                        label="Archive"
                        size="small"
                        onClick={() => act([thread], 'archive')}
                    >
                        <Archive size={16} />
                    </IconButton>
                ) : (
                    <IconButton
                        label="Move to inbox"
                        size="small"
                        onClick={() => act([thread], 'inbox')}
                    >
                        <Inbox size={16} />
                    </IconButton>
                )}
                {thread.mailbox === 'trash' ? (
                    <DeleteForever threads={[thread]} act={act} place="row" />
                ) : (
                    <IconButton
                        label="Move to the trash"
                        size="small"
                        onClick={() => act([thread], 'trash')}
                    >
                        <Trash2 size={16} />
                    </IconButton>
                )}
                <IconButton
                    label={unread ? 'Mark as read' : 'Mark as unread'}
                    size="small"
                    onClick={() => act([thread], unread ? 'read' : 'unread')}
                >
                    {unread ? <MailOpen size={16} /> : <Mail size={16} />}
                </IconButton>
            </div>
        </li>
    )
}

function LeftOutNote({ text }: { text: string }) {
    const { leftOut } = readSearch(text)
    if (leftOut === 0) return null
    return (
        <div
            role="status"
            className="flex shrink-0 items-center justify-center border-line border-b px-4 py-2 text-muted text-xs"
        >
            The mailbox reads the first {MAX_CONDITIONS} conditions of a search, so it leaves out
            the last {leftOut}.
        </div>
    )
}

function OtherNote() {
    return (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-2 border-line border-b px-4 py-2 text-muted text-xs">
            Mail for addresses that this mailbox does not have comes here, without notifications.
            <Link
                to="/settings/$section"
                params={{ section: 'addresses' }}
                className="font-semibold text-accent hover:underline"
            >
                Addresses in Settings
            </Link>
        </div>
    )
}

function TrashNote() {
    const emptyTrash = useEmptyTrash()
    return (
        <div className="flex shrink-0 items-center justify-center gap-2 border-line border-b px-4 py-2 text-muted text-xs">
            Conversations in the trash are deleted after 30 days.
            <ConfirmDialog
                opening={{
                    trigger: (
                        <button
                            type="button"
                            disabled={emptyTrash.isPending}
                            className="font-semibold text-accent hover:underline"
                        >
                            Empty the trash now
                        </button>
                    ),
                }}
                title="Empty the trash?"
                text="Every conversation in the trash, with its messages and files, is deleted from the mailbox. This cannot be undone."
                confirm="Empty the trash"
                onConfirm={() => emptyTrash.mutate()}
            />
        </div>
    )
}

function listName(query: ThreadListQuery, labels: readonly Label[]) {
    switch (query.kind) {
        case 'view':
            return TITLES[query.view]
        case 'label':
            return labels.find((label) => label.id === query.label)?.name ?? 'Label'
        case 'search':
            return 'Search'
        default: {
            const exhaustive: never = query
            return exhaustive
        }
    }
}

function useTitle(query: ThreadListQuery, labels: readonly Label[]) {
    const status = useStatus()
    const unread = status.data?.inboxUnread ?? 0
    const name = listName(query, labels)
    const title =
        query.kind === 'view' && query.view === 'inbox' && unread > 0
            ? `${name} (${unread}) - FMail`
            : `${name} - FMail`
    useEffect(() => {
        document.title = title
    }, [title])
}

const LIST_KEYS = ['next', 'previous', 'select', 'archive', 'trash', 'star', 'label'] as const

function rowsOf(list: HTMLUListElement | null) {
    return [...(list?.querySelectorAll<HTMLLIElement>(':scope > li') ?? [])]
}

function focusRow(row: HTMLLIElement | undefined) {
    row?.querySelector<HTMLElement>('a')?.focus()
}

function ThreadList({ query }: { query: ThreadListQuery }) {
    const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
    const [selected, setSelected] = useState<ReadonlySet<ThreadId>>(new Set())
    const [labelMenuOpen, setLabelMenuOpen] = useState(false)
    const list = useRef<HTMLUListElement>(null)
    const scrolled = useRef(0)
    const page = useThreadPage(query, cursors.at(-1) ?? null)
    useLayoutEffect(() => {
        if (list.current) list.current.scrollTop = scrolled.current
    }, [])
    const act = useThreadActions()
    const labels = useLabels().data ?? []
    const me = useMe().data
    useTitle(query, labels)
    const threads = page.data?.threads ?? []
    const chosen = threads.filter((thread) => selected.has(thread.id))
    const view = query.kind === 'view' ? query.view : null

    const select = (next: readonly ThreadSummary[]) =>
        setSelected(new Set(next.map((thread) => thread.id)))
    const toggle = (id: ThreadId) =>
        setSelected((current) => {
            const next = new Set(current)
            if (!next.delete(id)) next.add(id)
            return next
        })
    const turn = (next: readonly (string | null)[]) => {
        setCursors(next)
        setSelected(new Set())
        scrolled.current = 0
        if (list.current) list.current.scrollTop = 0
    }
    const actOnChosen: Act = (targets, action) => {
        act(targets, action)
        if (!KEEPS_SELECTION.has(action)) setSelected(new Set())
    }

    useEffect(() => {
        showListOrder(threads.map((thread) => thread.id))
    }, [threads])

    useShortcuts(LIST_KEYS, (id) => {
        const rows = rowsOf(list.current)
        const at = rows.findIndex((row) => row.contains(document.activeElement))
        const current = threads.find((thread) => thread.id === rows[at]?.dataset.thread)
        const targets = chosen.length > 0 ? chosen : current ? [current] : []
        const remove = (gone: readonly ThreadSummary[], action: 'archive' | 'trash') => {
            if (gone.length === 0) return
            const ids = new Set<string>(gone.map((thread) => thread.id))
            const stays = (row: HTMLLIElement) => !ids.has(row.dataset.thread ?? '')
            if (at !== -1)
                focusRow(rows.slice(at + 1).find(stays) ?? rows.slice(0, at).findLast(stays))
            actOnChosen(gone, action)
        }
        switch (id) {
            case 'next':
                focusRow(rows[Math.min(at + 1, rows.length - 1)])
                return
            case 'previous':
                focusRow(rows[Math.max(at - 1, 0)])
                return
            case 'select':
                if (current) toggle(current.id)
                return
            case 'archive':
                remove(
                    targets.filter((thread) => thread.mailbox === 'inbox'),
                    'archive'
                )
                return
            case 'trash':
                remove(
                    targets.filter((thread) => thread.mailbox !== 'trash'),
                    'trash'
                )
                return
            case 'star':
                if (targets.length > 0) {
                    act(targets, targets.every((thread) => thread.starred) ? 'unstar' : 'star')
                }
                return
            case 'label':
                if (chosen.length === 0 && current) setSelected(new Set([current.id]))
                if (targets.length > 0) setLabelMenuOpen(true)
                return
            default: {
                const exhaustive: never = id
                return exhaustive
            }
        }
    })

    let body: ReactNode
    if (query.kind === 'search' && !query.text.trim()) {
        body = <p className="grid flex-1 place-items-center p-8 text-muted">{emptyText(query)}</p>
    } else if (page.isPending) {
        body = LOADING
    } else if (page.isError) {
        const gone = page.error instanceof MailError && page.error.status === 404
        body = (
            <div role="alert" className="grid flex-1 place-content-center gap-3 p-8 text-center">
                <p className="text-muted">{problemOf(page.error)}</p>
                {gone ? (
                    <Link
                        to="/$view"
                        params={{ view: 'inbox' }}
                        className="text-accent hover:underline"
                    >
                        Go to the inbox
                    </Link>
                ) : (
                    <QuietButton onClick={() => page.refetch()}>Try again</QuietButton>
                )}
            </div>
        )
    } else if (threads.length === 0) {
        const firstAddress =
            me?.role === 'owner' &&
            me.addresses.length === 0 &&
            query.kind === 'view' &&
            query.view === 'inbox'
        body = firstAddress ? (
            <FirstAddress />
        ) : (
            <p className="grid flex-1 place-items-center p-8 text-muted">{emptyText(query)}</p>
        )
    } else {
        body = (
            <ul
                ref={list}
                onScroll={(event) => {
                    scrolled.current = event.currentTarget.scrollTop
                }}
                aria-label="Conversations"
                aria-busy={page.isPlaceholderData}
                className={`min-h-0 flex-1 overflow-y-auto ${page.isPlaceholderData ? 'opacity-60' : ''}`}
            >
                {threads.map((thread) => (
                    <ThreadRow
                        key={thread.id}
                        thread={thread}
                        query={query}
                        labels={labels}
                        selected={selected.has(thread.id)}
                        toggle={() => toggle(thread.id)}
                        act={act}
                    />
                ))}
            </ul>
        )
    }

    const first = (cursors.length - 1) * PAGE_SIZE + 1
    return (
        <>
            <div
                role="toolbar"
                aria-label="Actions on the list"
                className="flex h-12 shrink-0 items-center gap-1 border-line border-b px-2 max-sm:overflow-x-auto"
            >
                <SelectAll threads={threads} chosen={chosen} select={select} />
                {chosen.length > 0 ? (
                    <SelectionActions
                        chosen={chosen}
                        act={actOnChosen}
                        labelMenu={{ open: labelMenuOpen, onOpenChange: setLabelMenuOpen }}
                    />
                ) : (
                    <IconButton label="Refresh" onClick={() => page.refetch()}>
                        <RotateCw size={18} />
                    </IconButton>
                )}
                {query.kind === 'view' && query.view === 'inbox' ? (
                    <InboxFilters address={query.address} unread={query.unread} />
                ) : null}
                <div className="flex-1" />
                {threads.length > 0 ? (
                    <span className="px-2 text-muted text-xs max-sm:hidden">
                        {first}–{first + threads.length - 1}
                    </span>
                ) : null}
                <IconButton
                    label="Newer"
                    disabled={cursors.length === 1}
                    onClick={() => turn(cursors.slice(0, -1))}
                >
                    <ChevronLeft size={18} />
                </IconButton>
                <IconButton
                    label="Older"
                    disabled={!page.data?.nextCursor || page.isPlaceholderData}
                    onClick={() => turn([...cursors, page.data?.nextCursor ?? null])}
                >
                    <ChevronRight size={18} />
                </IconButton>
            </div>
            {view === 'trash' && threads.length > 0 ? <TrashNote /> : null}
            {view === 'other' ? <OtherNote /> : null}
            {query.kind === 'search' ? <LeftOutNote text={query.text} /> : null}
            {body}
        </>
    )
}

function KeptList({ query }: { query: ThreadListQuery }) {
    const open = useParams({ strict: false }).threadId !== undefined
    return (
        <>
            <Activity mode={open ? 'hidden' : 'visible'}>
                <ThreadList key={hashKey([query])} query={query} />
            </Activity>
            <Outlet />
        </>
    )
}

export function ViewScreen() {
    const view = viewSchema.safeParse(useParams({ strict: false }).view)
    const search = useSearch({ strict: false })
    if (!view.success) return <NotFound />
    const query: ThreadListQuery =
        view.data === 'inbox'
            ? {
                  kind: 'view',
                  view: 'inbox',
                  address: search.address ?? null,
                  unread: search.unread === true,
              }
            : { kind: 'view', view: view.data, address: null, unread: false }
    return <KeptList query={query} />
}

export function LabelScreen() {
    const label = labelIdSchema.safeParse(useParams({ strict: false }).labelId)
    if (!label.success) return <NotFound />
    return <KeptList query={{ kind: 'label', label: label.data }} />
}

export function SearchScreen() {
    const text = useSearch({ strict: false }).q ?? ''
    return <KeptList query={{ kind: 'search', text }} />
}
