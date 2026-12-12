import type { Me, Status, View } from '@flaremail/worker/contract'
import { useMutation } from '@tanstack/react-query'
import { Link, Navigate, Outlet, useLocation, useNavigate, useSearch } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import Archive from 'lucide-react/icons/archive'
import AtSign from 'lucide-react/icons/at-sign'
import File from 'lucide-react/icons/file'
import Inbox from 'lucide-react/icons/inbox'
import LogOut from 'lucide-react/icons/log-out'
import Mails from 'lucide-react/icons/mails'
import MenuIcon from 'lucide-react/icons/menu'
import Pencil from 'lucide-react/icons/pencil'
import SearchIcon from 'lucide-react/icons/search'
import Send from 'lucide-react/icons/send'
import SettingsIcon from 'lucide-react/icons/settings'
import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal'
import Star from 'lucide-react/icons/star'
import Tag from 'lucide-react/icons/tag'
import Trash2 from 'lucide-react/icons/trash-2'
import UserRound from 'lucide-react/icons/user-round'
import * as Dialog from 'radix-ui/dialog'
import * as Popover from 'radix-ui/popover'
import { Fragment, type ReactNode, useRef, useState, useSyncExternalStore } from 'react'
import { IconButton } from '#ui/button.tsx'
import { Menu } from '#ui/menu.tsx'
import { Toaster } from '#ui/toaster.tsx'
import { startNew } from '@/compose/start.ts'
import { useComposersOf } from '@/compose/store.ts'
import { ComposeWindows } from '@/compose/windows.tsx'
import { DemoBanner } from '@/demo/demo-banner.tsx'
import { ON_OUR_HOST, place, useRememberPerson } from '@/hosted/accounts.ts'
import { AccountSignedOut, MailboxNotFound } from '@/hosted/lobby.tsx'
import { OtherAccounts, SignOutOfAll } from '@/hosted/menu.tsx'
import { OlderMailbox } from '@/hosted/older-mailbox.tsx'
import { LABEL_STYLES } from '@/labels/colors.ts'
import { LabelOptions, NewLabelButton } from '@/labels/sidebar-labels.tsx'
import { MailError } from '@/lib/connection.ts'
import { size } from '@/lib/format.ts'
import { useLabels, useStatus, useStatusCheck, useUpgrade } from '@/lib/queries.ts'
import { SearchOptions } from '@/mail/search-options.tsx'
import { useKeyboard, useShortcuts } from '@/mail/shortcuts.ts'
import { ShortcutsDialog } from '@/mail/shortcuts-dialog.tsx'
import { UsageBanner } from '@/mail/usage-banner.tsx'
import { ChoosePassword } from '@/people/choose-password.tsx'
import { signOut, useSession } from '@/people/session.ts'
import { SignedOut, Unreachable } from '@/people/sign-in.tsx'
import { type SidebarState, THEMES, useSettings } from '@/store/settings.ts'

const VIEWS: readonly {
    view: View
    label: string
    Icon: LucideIcon
    for: 'everyone' | 'owners'
}[] = [
    { view: 'inbox', label: 'Inbox', Icon: Inbox, for: 'everyone' },
    { view: 'starred', label: 'Starred', Icon: Star, for: 'everyone' },
    { view: 'sent', label: 'Sent', Icon: Send, for: 'everyone' },
    { view: 'archive', label: 'Archive', Icon: Archive, for: 'everyone' },
    { view: 'other', label: 'Other addresses', Icon: Mails, for: 'owners' },
    { view: 'trash', label: 'Trash', Icon: Trash2, for: 'everyone' },
]

function unreadIn(view: View, status: Status | undefined) {
    if (view === 'inbox') return status?.inboxUnread ?? 0
    if (view === 'other') return status?.otherUnread ?? 0
    return 0
}

function UpgradeLink({ me }: { me: Me }) {
    const upgrade = useUpgrade(me.role === 'owner')
    if (!upgrade.data?.available) return null
    return (
        <a
            href={`${import.meta.env.SETUP_URL}/`}
            target="_blank"
            rel="noreferrer"
            aria-label="Open setup to upgrade to the latest version"
            className="shrink-0 whitespace-nowrap rounded-full px-1 py-2 text-accent text-sm hover:bg-hover sm:px-3"
        >
            <span className="max-lg:hidden">Open setup to upgrade to the latest version</span>
            <span className="lg:hidden">Upgrade</span>
        </a>
    )
}

function AccountMenu({ me }: { me: Me }) {
    const theme = useSettings((settings) => settings.theme)
    const setTheme = useSettings((settings) => settings.setTheme)
    const signingOut = useMutation({ mutationFn: signOut })
    const name = me.name.trim()
    useRememberPerson(me)
    return (
        <Menu.Root>
            <Menu.Trigger asChild={true}>
                <button
                    type="button"
                    aria-label="Account"
                    className="grid size-9 place-items-center rounded-full bg-primary-soft font-semibold text-accent"
                >
                    {name ? name.charAt(0).toUpperCase() : <UserRound size={18} />}
                </button>
            </Menu.Trigger>
            <Menu.Content align="end" className="w-72">
                <Menu.Label>
                    <span className="block font-medium text-fg text-sm">
                        {name || (me.role === 'owner' ? 'Owner' : 'Member')}
                    </span>
                    {me.role === 'owner'
                        ? 'Owner of this mailbox'
                        : `Mail of ${me.addresses.join(', ')}`}
                </Menu.Label>
                <Menu.Separator />
                {ON_OUR_HOST ? <OtherAccounts /> : null}
                <Menu.Label>Theme</Menu.Label>
                <Menu.RadioGroup value={theme}>
                    {THEMES.map((option) => (
                        <Menu.RadioItem
                            key={option.theme}
                            value={option.theme}
                            onSelect={() => setTheme(option.theme)}
                        >
                            {option.label}
                        </Menu.RadioItem>
                    ))}
                </Menu.RadioGroup>
                <Menu.Separator />
                <Menu.Item asChild={true}>
                    <Link to="/settings/$section" params={{ section: 'general' }}>
                        <SettingsIcon size={16} />
                        Settings
                    </Link>
                </Menu.Item>
                <Menu.Item
                    disabled={signingOut.isPending || signingOut.isSuccess}
                    onSelect={(event) => {
                        event.preventDefault()
                        signingOut.mutate()
                    }}
                >
                    <LogOut size={16} />
                    {signingOut.isPending || signingOut.isSuccess ? 'Signing out…' : 'Sign out'}
                </Menu.Item>
                {ON_OUR_HOST ? <SignOutOfAll /> : null}
                {signingOut.error ? (
                    <p role="alert" className="px-3 pb-2 text-danger text-xs">
                        {signingOut.error.message}
                    </p>
                ) : null}
            </Menu.Content>
        </Menu.Root>
    )
}

const ROW = 'flex h-8 items-center gap-4 rounded-r-full pr-3 pl-6 text-fg hover:bg-hover'
const ACTIVE_ROW = 'bg-selected font-semibold hover:bg-selected'

function DraftsLink({ open, active }: { open: boolean; active: boolean }) {
    const count = useStatus().data?.drafts ?? 0
    return (
        <li>
            <Link
                to="/drafts"
                title={open ? undefined : 'Drafts'}
                aria-current={active ? 'page' : undefined}
                className={`${ROW} ${active ? ACTIVE_ROW : ''}`}
            >
                <File size={18} className="shrink-0" />
                <span className={open ? 'flex-1 truncate' : 'sr-only'}>Drafts</span>
                {open && count > 0 ? <span className="text-xs">{count}</span> : null}
            </Link>
        </li>
    )
}

function Sidebar({ state, me, compose }: { state: SidebarState; me: Me; compose: () => void }) {
    const status = useStatus()
    const labels = useLabels()
    const path = useLocation({ select: (location) => location.pathname })
    const filtered = useSearch({ strict: false }).address ?? null
    const open = state === 'open'
    const isActive = (view: View) =>
        (path === `/${view}` || path.startsWith(`/${view}/`)) &&
        (view !== 'inbox' || filtered === null)
    return (
        <nav
            aria-label="Mail"
            className={`flex shrink-0 flex-col overflow-y-auto overflow-x-hidden pb-4 ${open ? 'w-64' : 'w-18'}`}
        >
            <div className={`pt-1 pb-3 ${open ? 'pl-2' : 'pl-3'}`}>
                <button
                    type="button"
                    onClick={compose}
                    aria-label={open ? undefined : 'Compose'}
                    title={open ? undefined : 'Compose'}
                    className={`flex h-14 items-center gap-3 rounded-2xl bg-primary-soft font-medium text-fg shadow-sm hover:shadow-float ${open ? 'px-5' : 'w-14 justify-center'}`}
                >
                    <Pencil size={20} className="shrink-0" />
                    {open ? 'Compose' : null}
                </button>
            </div>
            <ul className="pr-3">
                {VIEWS.filter((each) => each.for === 'everyone' || me.role === 'owner').map(
                    ({ view, label, Icon }) => {
                        const unread = unreadIn(view, status.data)
                        const drafts =
                            view === 'sent' ? (
                                <DraftsLink
                                    open={open}
                                    active={path === '/drafts' || path.startsWith('/drafts/')}
                                />
                            ) : null
                        return (
                            <Fragment key={view}>
                                <li>
                                    <Link
                                        to="/$view"
                                        params={{ view }}
                                        title={open ? undefined : label}
                                        aria-current={isActive(view) ? 'page' : undefined}
                                        className={`${ROW} ${isActive(view) ? ACTIVE_ROW : ''}`}
                                    >
                                        <Icon size={18} className="shrink-0" />
                                        <span className={open ? 'flex-1 truncate' : 'sr-only'}>
                                            {label}
                                        </span>
                                        {open && unread > 0 ? (
                                            <span className="font-semibold text-xs">{unread}</span>
                                        ) : null}
                                    </Link>
                                </li>
                                {drafts}
                            </Fragment>
                        )
                    }
                )}
            </ul>
            {open && me.addresses.length > 1 ? (
                <>
                    <h2 className="mt-5 mb-1 pl-6 font-semibold text-muted text-xs">Addresses</h2>
                    <ul className="pr-3">
                        {me.addresses.map((address) => {
                            const unread = status.data?.unreadByAddress[address] ?? 0
                            const active = path === '/inbox' && filtered === address
                            return (
                                <li key={address}>
                                    <Link
                                        to="/$view"
                                        params={{ view: 'inbox' }}
                                        search={{ address }}
                                        aria-current={active ? 'page' : undefined}
                                        className={`${ROW} ${active ? ACTIVE_ROW : ''}`}
                                    >
                                        <AtSign size={18} className="shrink-0" />
                                        <span className="flex-1 truncate">{address}</span>
                                        {unread > 0 ? (
                                            <span className="font-semibold text-xs">{unread}</span>
                                        ) : null}
                                    </Link>
                                </li>
                            )
                        })}
                    </ul>
                </>
            ) : null}
            {open ? (
                <div className="mt-5 mb-1 flex items-center pr-3 pl-6">
                    <h2 className="flex-1 font-semibold text-muted text-xs">Labels</h2>
                    <NewLabelButton />
                </div>
            ) : null}
            <ul aria-label="Labels" className={`pr-3 ${open ? '' : 'mt-5'}`}>
                {(labels.data ?? []).map((label) => {
                    const unread = status.data?.unreadByLabel[label.id] ?? 0
                    const own = `/label/${label.id}`
                    const active = path === own || path.startsWith(`${own}/`)
                    return (
                        <li key={label.id} className="group relative">
                            <Link
                                to="/label/$labelId"
                                params={{ labelId: label.id }}
                                title={open ? undefined : label.name}
                                aria-current={active ? 'page' : undefined}
                                className={`${ROW} ${active ? ACTIVE_ROW : ''} ${unread > 0 ? 'font-semibold' : ''}`}
                            >
                                <Tag
                                    size={18}
                                    className={`shrink-0 ${LABEL_STYLES[label.color].icon}`}
                                />
                                <span
                                    className={
                                        open
                                            ? 'flex-1 truncate group-focus-within:mr-7 group-hover:mr-7'
                                            : 'sr-only'
                                    }
                                >
                                    {label.name}
                                </span>
                                {open && unread > 0 ? (
                                    <span className="text-xs group-focus-within:invisible group-hover:invisible">
                                        {unread}
                                    </span>
                                ) : null}
                            </Link>
                            {open ? <LabelOptions label={label} /> : null}
                        </li>
                    )
                })}
            </ul>
            {open && status.data ? (
                <p className="mt-auto px-6 pt-6 text-muted text-xs">
                    {size(status.data.storage.r2Bytes + status.data.storage.dbBytes)} used
                </p>
            ) : null}
        </nav>
    )
}

const SEARCH_KEYS = ['search'] as const
const SHELL_KEYS = ['compose', 'inbox', 'help'] as const

function SearchBox() {
    const field = useRef<HTMLInputElement>(null)
    useShortcuts(SEARCH_KEYS, () => field.current?.focus())
    const navigate = useNavigate()
    const onResults = useLocation({ select: (location) => location.pathname === '/search' })
    const text = useSearch({ strict: false }).q ?? ''
    const [options, setOptions] = useState<string | null>(null)
    const search = (words: string) => navigate({ to: '/search', search: { q: words.trim() } })
    return (
        <search className="w-full max-w-2xl">
            <Popover.Root
                open={options !== null}
                onOpenChange={(open) => setOptions(open ? (field.current?.value ?? '') : null)}
            >
                <Popover.Anchor asChild={true}>
                    <form
                        className="flex h-12 w-full items-center gap-2 rounded-full bg-sunken pr-2 pl-4 focus-within:bg-raised focus-within:shadow-float"
                        onSubmit={(event) => {
                            event.preventDefault()
                            const words = new FormData(event.currentTarget).get('q')
                            search(typeof words === 'string' ? words : '')
                        }}
                    >
                        <SearchIcon size={18} className="shrink-0 text-muted" />
                        <input
                            ref={field}
                            key={onResults ? text : ''}
                            name="q"
                            type="search"
                            defaultValue={onResults ? text : ''}
                            placeholder="Search mail"
                            aria-label="Search mail"
                            className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted"
                        />
                        <Popover.Trigger asChild={true}>
                            <IconButton label="Search options" size="small">
                                <SlidersHorizontal size={18} />
                            </IconButton>
                        </Popover.Trigger>
                    </form>
                </Popover.Anchor>
                <Popover.Portal>
                    <Popover.Content
                        aria-label="Search options"
                        align="start"
                        sideOffset={6}
                        collisionPadding={8}
                        className="z-50 w-[max(var(--radix-popover-trigger-width),min(36rem,calc(100vw-16px)))] rounded-xl bg-raised p-4 text-fg shadow-float"
                    >
                        {options === null ? null : (
                            <SearchOptions
                                text={options}
                                onSearch={(words) => {
                                    setOptions(null)
                                    search(words)
                                }}
                            />
                        )}
                    </Popover.Content>
                </Popover.Portal>
            </Popover.Root>
        </search>
    )
}

const WIDE = '(min-width: 1024px)'

function onWidthChange(listener: () => void) {
    const query = matchMedia(WIDE)
    query.addEventListener('change', listener)
    return () => query.removeEventListener('change', listener)
}

const isWide = () => matchMedia(WIDE).matches

function Drawer({
    open,
    onOpenChange,
    children,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    children: ReactNode
}) {
    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Trigger asChild={true}>
                <IconButton label="Open the menu">
                    <MenuIcon size={20} />
                </IconButton>
            </Dialog.Trigger>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
                <Dialog.Content
                    aria-describedby={undefined}
                    className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-bg pt-3 shadow-float"
                >
                    <Dialog.Title className="sr-only">Menu</Dialog.Title>
                    {children}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    )
}

function Shell({ me, children }: { me: Me; children: ReactNode }) {
    useStatusCheck()
    useComposersOf(me.id)
    useKeyboard()
    const navigate = useNavigate()
    const [showingKeys, setShowingKeys] = useState(false)
    useShortcuts(SHELL_KEYS, (id) => {
        switch (id) {
            case 'compose':
                startNew()
                return
            case 'inbox':
                navigate({ to: '/$view', params: { view: 'inbox' } })
                return
            case 'help':
                setShowingKeys(true)
                return
            default: {
                const exhaustive: never = id
                return exhaustive
            }
        }
    })
    const sidebar = useSettings((settings) => settings.sidebar)
    const toggleSidebar = useSettings((settings) => settings.toggleSidebar)
    const wide = useSyncExternalStore(onWidthChange, isWide)
    const page = useLocation({ select: (location) => location.href })
    const [drawerAt, setDrawerAt] = useState<string | null>(null)
    const drawerOpen = drawerAt === page
    const composeFromDrawer = () => {
        setDrawerAt(null)
        startNew()
    }
    return (
        <div className="flex h-full flex-col">
            <header className="flex h-16 shrink-0 items-center gap-2 pr-2 pl-2 lg:pr-4 lg:pl-3">
                {wide ? (
                    <IconButton
                        label={sidebar === 'open' ? 'Close the menu' : 'Open the menu'}
                        onClick={toggleSidebar}
                    >
                        <MenuIcon size={20} />
                    </IconButton>
                ) : (
                    <Drawer
                        open={drawerOpen}
                        onOpenChange={(open) => setDrawerAt(open ? page : null)}
                    >
                        <Sidebar state="open" me={me} compose={composeFromDrawer} />
                    </Drawer>
                )}
                <Link
                    to="/$view"
                    params={{ view: 'inbox' }}
                    className="flex items-center gap-2 rounded-lg px-1 py-1"
                >
                    <img src="/favicon.svg" alt="" className="size-8" />
                    <span className="text-[22px] text-muted max-sm:sr-only">FMail</span>
                </Link>
                <div className="flex min-w-0 flex-1 justify-center px-1 sm:px-4">
                    <SearchBox />
                </div>
                <UpgradeLink me={me} />
                <Link
                    to="/settings/$section"
                    params={{ section: 'general' }}
                    aria-label="Settings"
                    title="Settings"
                    className="grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-hover max-sm:hidden"
                >
                    <SettingsIcon size={20} />
                </Link>
                <AccountMenu me={me} />
            </header>
            <div className="flex min-h-0 flex-1">
                {wide ? <Sidebar state={sidebar} me={me} compose={startNew} /> : null}
                <main className="mx-2 mb-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-surface lg:mr-4 lg:mb-4 lg:ml-0">
                    {place.kind === 'demo' ? <DemoBanner /> : null}
                    {ON_OUR_HOST && place.kind === 'account' ? <OlderMailbox /> : null}
                    <UsageBanner />
                    {children}
                </main>
            </div>
            <ComposeWindows />
            <ShortcutsDialog open={showingKeys} onOpenChange={setShowingKeys} />
            <Toaster />
        </div>
    )
}

export function MailLayout() {
    const session = useSession()
    switch (session.kind) {
        case 'checking':
            return null
        case 'signedOut':
            return ON_OUR_HOST ? <AccountSignedOut /> : <SignedOut />
        case 'unreachable':
            if (session.error instanceof MailError && session.error.code === 'no_mailbox') {
                return <MailboxNotFound />
            }
            return <Unreachable error={session.error} retry={session.retry} />
        case 'signedIn':
            if (session.me.hasPassword === false) return <ChoosePassword me={session.me} />
            return (
                <Shell me={session.me}>
                    <Outlet />
                </Shell>
            )
        default: {
            const exhaustive: never = session
            return exhaustive
        }
    }
}

export function Home() {
    return <Navigate to="/$view" params={{ view: 'inbox' }} replace={true} />
}

export function NotFound() {
    return (
        <div className="grid flex-1 place-content-center gap-2 p-8 text-center text-muted">
            <p>This page does not exist.</p>
            <Link to="/$view" params={{ view: 'inbox' }} className="text-accent hover:underline">
                Go to the inbox
            </Link>
        </div>
    )
}
