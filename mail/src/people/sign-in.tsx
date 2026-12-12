import type { Me } from '@flaremail/worker/contract'
import { useMutation } from '@tanstack/react-query'
import { Navigate, useLocation, useNavigate } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { MailError, problemOf } from '@/lib/connection.ts'
import { PairWithCode } from '@/people/pairing.tsx'
import { signInWithLink, signInWithPassword, useSession } from '@/people/session.ts'
import { PasswordField, UsernameField } from '@/people/sign-in-fields.tsx'
import { signInProblem } from '@/people/sign-in-text.ts'

const SETUP = `${import.meta.env.SETUP_URL}/`
const SITE = 'https://flaremail.app/'

export function GetYourOwn() {
    return (
        <p className="mt-6 border-line border-t pt-4 text-muted text-xs">
            This mailbox runs on its owner's Cloudflare account, with FlareMail.{' '}
            <a href={SITE} className="text-accent hover:underline">
                Get your own
            </a>
        </p>
    )
}

export function GetThePhoneApp() {
    return (
        <a href={SITE} className="inline-block text-accent text-sm hover:underline">
            Get the FlareMail phone app
        </a>
    )
}

export function Panel({
    title,
    wide = false,
    children,
}: {
    title: string
    wide?: boolean
    children: ReactNode
}) {
    return (
        <main className="grid min-h-full place-items-center p-6">
            <section
                className={`w-full rounded-2xl bg-surface p-8 shadow-float ${wide ? 'max-w-3xl' : 'max-w-sm'}`}
            >
                <div className="flex items-center gap-2">
                    <img src="/favicon.svg" alt="" className="size-8" />
                    <span className="text-lg text-muted">FMail</span>
                </div>
                <h1 className="mt-6 font-semibold text-xl">{title}</h1>
                {children}
            </section>
        </main>
    )
}

function PasswordSignIn() {
    const [username, setUsername] = useState('')
    const [password, setPassword] = useState('')
    const signIn = useMutation({ mutationFn: signInWithPassword })
    const busy = signIn.isPending || signIn.isSuccess
    return (
        <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault()
                signIn.mutate({ username, password })
            }}
        >
            <UsernameField value={username} onChange={setUsername} autoFocus={true} />
            <PasswordField
                label="Password"
                kind="current"
                value={password}
                onChange={setPassword}
            />
            <PrimaryButton type="submit" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
            </PrimaryButton>
            {signIn.error ? (
                <p role="alert" className="text-danger">
                    {signInProblem(signIn.error)}
                </p>
            ) : null}
        </form>
    )
}

export function SignedOut() {
    return (
        <Panel title="Sign in" wide={true}>
            <div className="mt-6 grid gap-8 sm:grid-cols-[1fr_auto]">
                <PasswordSignIn />
                <div className="border-line border-t pt-6 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-8">
                    <h2 className="font-medium">Or approve this browser</h2>
                    <p className="mt-1 max-w-64 text-muted text-sm">
                        On a device where you are signed in: scan the code with the FlareMail phone
                        app, or type it in Settings, Devices.
                    </p>
                    <PairWithCode />
                </div>
            </div>
            <p className="mt-6 text-muted text-xs">
                Got an invitation? Open its link in this browser. Forgot your password? Ask an owner
                of the mailbox to reset it. An owner can also{' '}
                <a href={SETUP} className="text-accent hover:underline">
                    sign in from setup
                </a>
                .
            </p>
            <GetYourOwn />
        </Panel>
    )
}

export function Unreachable({ error, retry }: { error: Error; retry: () => void }) {
    return (
        <Panel title="The mailbox did not open">
            <p className="mt-2 text-muted">{problemOf(error)}</p>
            <PrimaryButton className="mt-6 w-full" onClick={retry}>
                Try again
            </PrimaryButton>
        </Panel>
    )
}

function personOf(me: Me) {
    if (me.name.trim()) return me.name.trim()
    return me.role === 'owner' ? 'the owner' : (me.addresses[0] ?? 'a member')
}

// The link is used only on a click: some mail scanners open links in a browser of their own, and
// would use up the code before its person does.
function LinkSignIn({ code, current }: { code: string; current: Me | null }) {
    const signIn = useMutation({ mutationFn: signInWithLink })
    const navigate = useNavigate()
    const busy = signIn.isPending || signIn.isSuccess
    const failure =
        signIn.error instanceof MailError && signIn.error.code === 'code_invalid'
            ? 'This link has expired or was used already. Ask for a new one.'
            : signIn.error && problemOf(signIn.error)
    return (
        <Panel title={current ? 'Sign in as someone else?' : 'Sign in'}>
            <p className="mt-2 text-muted">
                {current
                    ? `You are signed in as ${personOf(current)}. This link signs this browser in as the person it was made for, and signs you out here.`
                    : 'This link signs this browser in to the mailbox. It works once.'}
            </p>
            <PrimaryButton
                className="mt-6 w-full"
                disabled={busy}
                onClick={() => signIn.mutate(code)}
            >
                {busy ? 'Signing in…' : 'Sign in'}
            </PrimaryButton>
            {current ? (
                <QuietButton
                    className="mt-2 w-full"
                    disabled={busy}
                    onClick={() =>
                        navigate({ to: '/$view', params: { view: 'inbox' }, replace: true })
                    }
                >
                    Stay signed in as {personOf(current)}
                </QuietButton>
            ) : null}
            {failure ? (
                <p role="alert" className="mt-4 text-danger">
                    {failure}
                </p>
            ) : null}
            {current ? null : <GetYourOwn />}
        </Panel>
    )
}

// /pair#<code>: the code after the # never reaches a server
export function PairScreen() {
    const code = useLocation({ select: (location) => location.hash })
    const session = useSession()
    switch (session.kind) {
        case 'checking':
            return null
        case 'unreachable':
            return <Unreachable error={session.error} retry={session.retry} />
        case 'signedOut':
            return code ? <LinkSignIn code={code} current={null} /> : <SignedOut />
        case 'signedIn':
            return code ? (
                <LinkSignIn code={code} current={session.me} />
            ) : (
                <Navigate to="/$view" params={{ view: 'inbox' }} replace={true} />
            )
        default: {
            const exhaustive: never = session
            return exhaustive
        }
    }
}
