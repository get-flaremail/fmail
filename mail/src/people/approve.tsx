import { useMutation, useQuery } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { MailError, mailbox, problemOf } from '@/lib/connection.ts'
import { listDate } from '@/lib/format.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'
import { useSession } from '@/people/session.ts'
import { GetThePhoneApp, Panel } from '@/people/sign-in.tsx'

const SEPARATORS = /[\s-]/gu

function failureOf(error: Error) {
    return error instanceof MailError && error.code === 'code_invalid'
        ? 'No browser is waiting with this code. Check the code, or show a new one there.'
        : problemOf(error)
}

function Asking({ code, cancel }: { code: string; cancel: () => void }) {
    const info = useQuery({
        queryKey: ['pairing', 'info', code],
        queryFn: () => mailbox.pairing(code),
        retry: false,
    })
    const approve = useMutation({
        mutationFn: () => mailbox.approvePairing(code),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: mailKeys.devices }),
    })
    if (info.isPending)
        return <div role="status" aria-label="Looking for the browser" className="h-24" />
    if (info.isError) {
        return (
            <div className="flex flex-col items-start gap-3">
                <p role="alert" className="text-danger text-sm">
                    {failureOf(info.error)}
                </p>
                <QuietButton onClick={cancel}>Type the code again</QuietButton>
            </div>
        )
    }
    const { name } = info.data
    if (approve.isSuccess) {
        return (
            <div className="flex flex-col items-start gap-3">
                <p role="status">
                    {name} is signed in. It can take a few seconds to open the mailbox.
                </p>
                <QuietButton onClick={cancel}>Approve another device</QuietButton>
            </div>
        )
    }
    return (
        <div className="flex flex-col gap-3">
            <p>
                <span className="font-semibold">{name}</span> asks to sign in as you. It asked at{' '}
                {listDate(info.data.createdAt)}.
            </p>
            <p className="text-muted text-sm">
                Approve only a device that is in front of you. It will see the mail that you see.
            </p>
            {approve.error ? (
                <p role="alert" className="text-danger text-sm">
                    {failureOf(approve.error)}
                </p>
            ) : null}
            <div className="flex gap-2">
                <PrimaryButton disabled={approve.isPending} onClick={() => approve.mutate()}>
                    Approve
                </PrimaryButton>
                <QuietButton onClick={cancel}>Cancel</QuietButton>
            </div>
        </div>
    )
}

export function ApproveDevice({ initialCode }: { initialCode: string }) {
    const [code, setCode] = useState(initialCode)
    const [typed, setTyped] = useState(initialCode)
    const inputId = useId()
    if (code) return <Asking key={code} code={code} cancel={() => setCode('')} />
    return (
        <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
                event.preventDefault()
                setCode(typed.replace(SEPARATORS, '').toUpperCase())
            }}
        >
            <div className="flex flex-col gap-1.5">
                <label htmlFor={inputId} className="font-medium text-muted text-xs">
                    Code on the new device
                </label>
                <input
                    id={inputId}
                    value={typed}
                    onChange={(event) => setTyped(event.target.value)}
                    placeholder="ABCD-EFGH"
                    autoComplete="off"
                    spellCheck={false}
                    className="h-10 w-44 rounded-lg border border-line-strong bg-transparent px-3 font-mono uppercase tracking-widest outline-none focus:border-primary"
                />
            </div>
            <PrimaryButton type="submit" disabled={typed.replace(SEPARATORS, '') === ''}>
                Next
            </PrimaryButton>
        </form>
    )
}

export function ApproveScreen() {
    const code = useLocation({ select: (location) => location.hash })
    const session = useSession()
    switch (session.kind) {
        case 'checking':
            return null
        case 'signedIn':
            return (
                <Panel title="Approve a sign-in">
                    <div className="mt-4">
                        <ApproveDevice initialCode={code.toUpperCase()} />
                    </div>
                </Panel>
            )
        case 'signedOut':
        case 'unreachable':
            return (
                <Panel title="Approve a sign-in">
                    <p className="mt-2 text-muted">
                        This device is not signed in to the mailbox, so it cannot let another one
                        in. Scan the code with the FlareMail phone app, or type it in Settings,
                        Devices on a device where you are signed in.
                    </p>
                    <div className="mt-4">
                        <GetThePhoneApp />
                    </div>
                </Panel>
            )
        default: {
            const exhaustive: never = session
            return exhaustive
        }
    }
}
