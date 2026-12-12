import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { QuietButton } from '#ui/button.tsx'
import { ReadOnlyField } from '#ui/read-only-field.tsx'
import { MailError, mailbox, problemOf } from '@/lib/connection.ts'
import { thisDevice } from '@/lib/device.ts'
import { QrCode } from '@/people/qr-code.tsx'
import { startNewSession } from '@/people/session.ts'

const CHECK_EVERY_MS = 2000

function approveLink(code: string) {
    return `${location.origin}/approve#${code}`
}

async function collect(secret: string) {
    const claim = await mailbox.claimPairing(secret)
    if (claim.kind === 'approved') {
        startNewSession(location.pathname === '/pair' ? '/inbox' : location.href)
    }
    return claim
}

function Waiting({ secret, renew }: { secret: string; renew: () => void }) {
    const claim = useQuery({
        queryKey: ['pairing', 'claim', secret],
        queryFn: () => collect(secret),
        refetchInterval: (query) => (query.state.error ? false : CHECK_EVERY_MS),
        retry: false,
    })
    if (claim.error) {
        const expired = claim.error instanceof MailError && claim.error.code === 'code_invalid'
        return (
            <div role="alert" className="mt-4 flex flex-col items-start gap-2 text-sm">
                <p className="text-danger">
                    {expired ? 'This code has expired.' : problemOf(claim.error)}
                </p>
                <QuietButton onClick={renew}>Show a new code</QuietButton>
            </div>
        )
    }
    return (
        <p role="status" className="mt-4 text-muted text-sm">
            {claim.data?.kind === 'approved'
                ? 'Approved. Opening the mailbox…'
                : 'Waiting for approval…'}
        </p>
    )
}

export function PairWithCode() {
    const [attempt, setAttempt] = useState(0)
    const pairing = useQuery({
        queryKey: ['pairing', 'start', attempt],
        queryFn: () => mailbox.startPairing(thisDevice()),
        staleTime: Number.POSITIVE_INFINITY,
        refetchOnWindowFocus: false,
        retry: false,
    })
    if (pairing.isPending) {
        return <div role="status" aria-label="Making a code" className="mt-6 h-72" />
    }
    if (pairing.isError) {
        return (
            <div role="alert" className="mt-6 flex flex-col items-start gap-2 text-sm">
                <p className="text-danger">{problemOf(pairing.error)}</p>
                <QuietButton onClick={() => setAttempt(attempt + 1)}>Try again</QuietButton>
            </div>
        )
    }
    const { code, secret } = pairing.data
    return (
        <div className="mt-6 flex flex-col items-center">
            <QrCode
                text={approveLink(code)}
                label="A code to scan with a device where you are signed in"
            />
            <p className="mt-4 text-muted text-xs">Or type this code there</p>
            <ReadOnlyField
                label="Sign-in code"
                value={code}
                className="w-56 text-center font-mono font-semibold text-2xl tracking-widest"
            />
            <Waiting key={secret} secret={secret} renew={() => setAttempt(attempt + 1)} />
        </div>
    )
}
