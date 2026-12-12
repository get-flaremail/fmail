import { LINK_MS, MINUTE_MS } from '@flaremail/worker/contract'
import type { Mailbox, SetupNote } from '@flaremail/worker/setup/model'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Share from 'lucide-react/icons/share-2'
import { type ReactNode, useId } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { showToast } from '#ui/toast.ts'
import { deviceTokenNow, setup } from '@/lib/host.ts'
import { Actions, Card, OutLink } from '@/setup/parts.tsx'

const SITE = 'https://flaremail.app/'
const OUR_HOST = 'inbox.flaremail.app'
const FRESH_LINK_MS = LINK_MS - 2 * MINUTE_MS

function SectionLink({ to, children }: { to: string; children: ReactNode }) {
    return (
        <a href={`#${to}`} className="text-accent hover:underline">
            {children}
        </a>
    )
}

function noteText(note: SetupNote): ReactNode {
    switch (note.kind) {
        case 'verifiedOnly':
            return (
                <>
                    On Cloudflare's free plan, mail goes only to addresses that you verified. Add
                    them under <SectionLink to="recipients">Recipients</SectionLink>.
                </>
            )
        case 'sendingSkipped':
            return (
                <>
                    Mail is not sent from {note.domains.join(', ')}. Turn sending on under{' '}
                    <SectionLink to="domain">Domain</SectionLink>.
                </>
            )
        default: {
            const exhaustive: never = note
            return exhaustive
        }
    }
}

type Where = 'own page' | 'our host'

function useSignInLink(mailbox: Mailbox, where: Where) {
    const origin = mailbox.url
    const queryKey = ['handover', origin, where]
    const queryClient = useQueryClient()
    const link = useQuery({
        queryKey,
        queryFn: async () => {
            const token = deviceTokenNow()
            if (!token) throw new Error('This page is not connected to the mailbox.')
            const { code } = await setup.context.mail.makeCode({ url: mailbox.url, token })
            return where === 'own page'
                ? `${origin}/pair#${code}`
                : `https://${OUR_HOST}/pair#${new URL(origin).host}/${code}`
        },
        staleTime: FRESH_LINK_MS,
        refetchInterval: FRESH_LINK_MS,
    })
    return { href: link.data, used: () => queryClient.invalidateQueries({ queryKey }) }
}

function OpenMailbox({ mailbox }: { mailbox: Mailbox }) {
    const own = useSignInLink(mailbox, 'own page')
    const ours = useSignInLink(mailbox, 'our host')
    return (
        <>
            {own.href ? (
                <OutLink look="primary" href={own.href} onClick={own.used}>
                    Open your mailbox
                </OutLink>
            ) : (
                <PrimaryButton disabled={true}>Open your mailbox</PrimaryButton>
            )}
            {ours.href ? (
                <OutLink look="quiet" href={ours.href} onClick={ours.used}>
                    Open at {OUR_HOST}
                </OutLink>
            ) : (
                <QuietButton disabled={true}>Open at {OUR_HOST}</QuietButton>
            )}
        </>
    )
}

async function share() {
    const data = {
        title: 'FlareMail',
        text: 'Mail on your own domain, in your own Cloudflare account. Free to set up.',
        url: SITE,
    }
    if (navigator.share) {
        try {
            await navigator.share(data)
        } catch {
            // the person closed the share sheet
        }
        return
    }
    await navigator.clipboard.writeText(SITE)
    showToast('The link is copied.')
}

function useAddresses(mailbox: Mailbox) {
    return useQuery({
        queryKey: ['addresses', mailbox.url],
        queryFn: async () => {
            const token = deviceTokenNow()
            if (!token) throw new Error('This page is not connected to the mailbox.')
            return (await setup.context.mail.me({ url: mailbox.url, token })).addresses
        },
    })
}

function MailboxState({ mailbox }: { mailbox: Mailbox }) {
    const health = useQuery({
        queryKey: ['health', mailbox.url],
        queryFn: () => setup.context.mail.health(mailbox.url),
    })
    const addresses = useAddresses(mailbox)
    const rows = [
        ['Domain', mailbox.domains.map((domain) => domain.name).join(', ')],
        ['Addresses', addresses.data ? addresses.data.join(', ') || 'None yet' : ''],
        ['Mail app', new URL(mailbox.url).host],
        ['Worker', health.data ? `Version ${health.data.version}` : ''],
    ]
    return (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
            {rows.map(([name, value]) => (
                <div key={name} className="contents">
                    <dt className="text-muted">{name}</dt>
                    <dd className="truncate">{value}</dd>
                </div>
            ))}
        </dl>
    )
}

export function TellAFriend() {
    const titleId = useId()
    return (
        <section
            aria-labelledby={titleId}
            className="flex flex-col gap-3 rounded-2xl bg-primary p-5 text-on-primary"
        >
            <h2 id={titleId} className="font-semibold text-lg">
                Tell a friend
            </h2>
            <p>
                FlareMail is free, and each mailbox runs on its owner's own Cloudflare account. If
                you know someone who would like mail on their own domain, send them the link.
            </p>
            <Actions>
                <button
                    type="button"
                    onClick={share}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-on-primary px-6 font-medium text-primary hover:opacity-90"
                >
                    <Share size={16} />
                    Share FlareMail
                </button>
            </Actions>
        </section>
    )
}

export function Overview({ mailbox, notes }: { mailbox: Mailbox; notes: SetupNote[] }) {
    return (
        <Card title="Your mailbox is ready">
            <MailboxState mailbox={mailbox} />
            {notes.length > 0 ? (
                <ul aria-label="Notes" className="flex flex-col gap-2 text-sm">
                    {notes.map((note) => (
                        <li key={note.kind} className="rounded-lg bg-sunken px-3 py-2">
                            {noteText(note)}
                        </li>
                    ))}
                </ul>
            ) : null}
            <Actions>
                <OpenMailbox mailbox={mailbox} />
            </Actions>
            <p className="text-muted text-sm">
                Each button signs this browser in to your mailbox. The first time, you choose a
                username and password, which sign you in on your other devices. Then you add the
                mailbox's addresses in Settings.
            </p>
        </Card>
    )
}
