import { OfflineError } from '@flaremail/worker/setup/http'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { forgetAccount, lastSlot, place, saveAccount } from '@/hosted/accounts.ts'
import { connectTo, MailError } from '@/lib/connection.ts'
import { thisDevice } from '@/lib/device.ts'
import { keyOf } from '@/people/session.ts'
import { GetYourOwn, Panel } from '@/people/sign-in.tsx'
import { PasswordField, UsernameField } from '@/people/sign-in-fields.tsx'
import { signInProblem } from '@/people/sign-in-text.ts'
import { FIELD, FIELD_LABEL } from '@/settings/styles.ts'

const SETUP = `${import.meta.env.SETUP_URL}/`
const LOCAL = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/u
const TYPED_HOST = /^(?:https?:\/\/)?(?<host>[^/?#\s]+)/iu

const SCHEME_SOURCE = /^[a-z]+:$/u

const REACHABLE = import.meta.env.MAILBOXES.split(' ')
    .filter(Boolean)
    .map((source) => {
        if (SCHEME_SOURCE.test(source)) return (origin: string) => origin.startsWith(`${source}//`)
        const host = new RegExp(
            `^${source.replaceAll('.', '\\.').replace('*', '[a-z0-9-]+(?:\\.[a-z0-9-]+)*')}$`,
            'u'
        )
        return (origin: string) => host.test(origin)
    })

interface Target {
    origin: string
    code: string
}

function targetOf(text: string): Target | null {
    let url: URL
    try {
        url = new URL(text.trim())
    } catch {
        return null
    }
    const hash = url.hash.slice(1)
    if (url.pathname !== '/pair' || hash === '') return null
    if (url.origin !== location.origin) return { origin: url.origin, code: hash }
    const cut = hash.lastIndexOf('/')
    if (cut <= 0 || cut === hash.length - 1) return null
    const host = hash.slice(0, cut)
    return { origin: `${LOCAL.test(host) ? 'http' : 'https'}://${host}`, code: hash.slice(cut + 1) }
}

function mailboxOrigin(text: string) {
    const host = TYPED_HOST.exec(text.trim())?.groups?.host
    if (!host) return null
    try {
        return new URL(`${LOCAL.test(host) ? 'http' : 'https'}://${host}`).origin
    } catch {
        return null
    }
}

type Way = { kind: 'link'; code: string } | { kind: 'password'; username: string; password: string }

async function signIn(origin: string, way: Way, replacing?: number) {
    if (!REACHABLE.some((reaches) => reaches(origin))) {
        throw new Error(
            `The app here cannot reach the mailbox at ${origin}. Use its https address.`
        )
    }
    const connection = connectTo({ origin, proof: { kind: 'none' } })
    const session =
        way.kind === 'link'
            ? await connection.signInWithCode(way.code, thisDevice())
            : await connection.logIn({
                  username: way.username,
                  key: await keyOf(connection, way),
                  device: thisDevice(),
              })
    if (!session.token) throw new Error('The mailbox gave this browser no token.')
    const token = session.token
    const me = await connectTo({ origin, proof: { kind: 'token', token } }).me()
    const { slot, replaced } = saveAccount({
        url: origin,
        userId: session.userId,
        deviceId: session.deviceId,
        token,
        name: me.name.trim(),
        address: me.addresses[0] ?? '',
        role: me.role,
        username: me.username ?? undefined,
    })
    if (replaced) {
        await connectTo({ origin: replaced.url, proof: { kind: 'token', token: replaced.token } })
            .signOut()
            .catch(() => undefined)
    }
    if (replacing !== undefined && replacing !== slot) forgetAccount(replacing)
    location.assign(`/u/${slot}/inbox`)
}

function failureOf(error: Error) {
    if (error instanceof MailError && error.code === 'code_invalid') {
        return 'This link has expired or was used already. Ask for a new one.'
    }
    return error instanceof MailError || error instanceof OfflineError
        ? signInProblem(error)
        : error.message
}

function Problem({ text }: { text: string }) {
    return (
        <p role="alert" className="text-danger">
            {text}
        </p>
    )
}

function PasswordForm({
    action,
    known,
    replacing,
}: {
    action: string
    known?: { url: string | null; username: string }
    replacing?: number
}) {
    const addressId = useId()
    const hintId = useId()
    const [address, setAddress] = useState('')
    const [username, setUsername] = useState(known?.username ?? '')
    const [password, setPassword] = useState('')
    const signingIn = useMutation({
        mutationFn: async () => {
            const origin = known?.url ?? mailboxOrigin(address)
            if (!origin) throw new Error("This is not a mailbox's address.")
            await signIn(origin, { kind: 'password', username, password }, replacing)
        },
    })
    const busy = signingIn.isPending || signingIn.isSuccess
    return (
        <form
            className="mt-6 flex flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault()
                signingIn.mutate()
            }}
        >
            {known?.url ? null : (
                <div className="flex flex-col gap-1.5">
                    <label htmlFor={addressId} className={FIELD_LABEL}>
                        Mailbox address
                    </label>
                    <input
                        id={addressId}
                        value={address}
                        required={true}
                        inputMode="url"
                        autoCapitalize="none"
                        spellCheck={false}
                        aria-describedby={hintId}
                        // biome-ignore lint/a11y/noAutofocus: the page opens to sign in
                        autoFocus={true}
                        onChange={(event) => setAddress(event.target.value)}
                        className={FIELD}
                    />
                    <p id={hintId} className="text-muted text-xs">
                        Where the mailbox opens, such as
                        fmail-example-com-ab12cd34ef.you.workers.dev. Its owner finds it in setup,
                        under Mail app.
                    </p>
                </div>
            )}
            <UsernameField value={username} onChange={setUsername} />
            <PasswordField
                label="Password"
                kind="current"
                value={password}
                onChange={setPassword}
            />
            <PrimaryButton type="submit" disabled={busy}>
                {busy ? 'Signing in…' : action}
            </PrimaryButton>
            {signingIn.error ? <Problem text={failureOf(signingIn.error)} /> : null}
        </form>
    )
}

function LinkForm({ replacing }: { replacing?: number }) {
    const id = useId()
    const [text, setText] = useState('')
    const [notALink, setNotALink] = useState(false)
    const signingIn = useMutation({
        mutationFn: (target: Target) =>
            signIn(target.origin, { kind: 'link', code: target.code }, replacing),
    })
    const busy = signingIn.isPending || signingIn.isSuccess
    return (
        <form
            className="mt-3 flex flex-col gap-1.5"
            onSubmit={(event) => {
                event.preventDefault()
                const target = targetOf(text)
                setNotALink(target === null)
                if (target) signingIn.mutate(target)
            }}
        >
            <label htmlFor={id} className={FIELD_LABEL}>
                Sign-in link
            </label>
            <div className="flex gap-2">
                <input
                    id={id}
                    type="url"
                    required={true}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    className={`${FIELD} min-w-0 flex-1`}
                />
                <QuietButton type="submit" disabled={busy}>
                    {busy ? 'Signing in…' : 'Use the link'}
                </QuietButton>
            </div>
            {notALink ? (
                <Problem text="This is not a sign-in link. A sign-in link has /pair# and a code." />
            ) : null}
            {signingIn.error ? <Problem text={failureOf(signingIn.error)} /> : null}
        </form>
    )
}

function WithALink({ replacing }: { replacing?: number }) {
    return (
        <div className="mt-6 border-line border-t pt-4">
            <p className="text-muted text-sm">
                Got an invitation, or a link from setup? Open it in this browser, or paste it here.
            </p>
            <LinkForm replacing={replacing} />
        </div>
    )
}

function KeptHere() {
    return (
        <p className="mt-6 border-line border-t pt-4 text-muted text-xs">
            Your accounts stay in this browser. Our server keeps nothing.
        </p>
    )
}

function Welcome() {
    return (
        <Panel title="Sign in">
            <PasswordForm action="Sign in" />
            <WithALink />
            <p className="mt-6 text-muted text-sm">
                <a href="/demo/" className="text-accent hover:underline">
                    Try the demo
                </a>{' '}
                with made-up mail, or{' '}
                <a href={SETUP} className="text-accent hover:underline">
                    set up your own mailbox
                </a>
                .
            </p>
            <KeptHere />
        </Panel>
    )
}

function AddAccount() {
    return (
        <Panel title="Add another account">
            <PasswordForm action="Add account" />
            <WithALink />
            <p className="mt-6 text-sm">
                <a href="/" className="text-accent hover:underline">
                    Back to your mail
                </a>
            </p>
            <KeptHere />
        </Panel>
    )
}

// The link is used only on a click: some mail scanners open links in a browser of their own, and
// would use up the code before its person does.
function LinkScreen({ target }: { target: Target }) {
    const signingIn = useMutation({
        mutationFn: (link: Target) => signIn(link.origin, { kind: 'link', code: link.code }),
    })
    const busy = signingIn.isPending || signingIn.isSuccess
    return (
        <Panel title="Sign in">
            <p className="mt-2 text-muted">
                This link signs this browser in to the mailbox at {new URL(target.origin).host}. It
                works once.
            </p>
            <PrimaryButton
                className="mt-6 w-full"
                disabled={busy}
                onClick={() => signingIn.mutate(target)}
            >
                {busy ? 'Signing in…' : 'Sign in'}
            </PrimaryButton>
            {signingIn.error ? (
                <div className="mt-4">
                    <Problem text={failureOf(signingIn.error)} />
                </div>
            ) : null}
            <KeptHere />
            <GetYourOwn />
        </Panel>
    )
}

export function AccountSignedOut() {
    if (place.kind !== 'account') return null
    const { account, slot } = place
    return (
        <Panel title="Signed out">
            <p className="mt-2 text-muted">
                The mailbox at {new URL(account.url).host} signed this browser out of{' '}
                {account.address || 'this account'}. Sign in again, or remove the account from this
                browser.
            </p>
            <PasswordForm
                action="Sign in again"
                known={{ url: account.url, username: account.username ?? '' }}
            />
            <WithALink />
            <RemoveFromBrowser slot={slot} />
            <KeptHere />
        </Panel>
    )
}

export function MailboxNotFound() {
    if (place.kind !== 'account') return null
    const { account, slot } = place
    return (
        <Panel title="Mailbox not found">
            <p className="mt-2 text-muted">
                The mailbox for {account.address || 'this account'} is no longer at{' '}
                {new URL(account.url).host}. Its owner may have moved or removed it. Sign in again
                at its new address, or remove the account from this browser.
            </p>
            <PasswordForm
                action="Sign in again"
                known={{ url: null, username: account.username ?? '' }}
                replacing={slot}
            />
            <WithALink replacing={slot} />
            <RemoveFromBrowser slot={slot} />
            <KeptHere />
        </Panel>
    )
}

function RemoveFromBrowser({ slot }: { slot: number }) {
    return (
        <QuietButton
            className="mt-2 w-full"
            onClick={() => {
                forgetAccount(slot)
                location.replace('/')
            }}
        >
            Remove from this browser
        </QuietButton>
    )
}

export function Lobby() {
    const path = location.pathname
    const signingIn = path === '/pair' || path === '/add'
    const last = signingIn ? null : lastSlot()
    useEffect(() => {
        if (last !== null) location.replace(`/u/${last}/inbox`)
    }, [last])
    if (last !== null) return null
    if (path === '/add') return <AddAccount />
    const target = path === '/pair' ? targetOf(location.href) : null
    return target ? <LinkScreen target={target} /> : <Welcome />
}
