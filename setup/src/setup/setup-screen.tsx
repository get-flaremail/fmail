import { ServiceLimitError } from '@flaremail/worker/setup/cloudflare/request'
import {
    type Mailbox,
    type SetupNote,
    type SetupStatus,
    STEPS,
    type StepId,
} from '@flaremail/worker/setup/model'
import Check from 'lucide-react/icons/check'
import CircleAlert from 'lucide-react/icons/circle-alert'
import LoaderCircle from 'lucide-react/icons/loader-circle'
import { type ReactNode, useEffect } from 'react'
import { currentChoices, setup, useChoices, useQueued, useSetup } from '@/lib/host.ts'
import { useSession } from '@/lib/session.ts'
import { useRemovalState } from '@/manage/removal.ts'
import { FinishRemoving, Removed } from '@/manage/remove.tsx'
import { LimitScreen } from '@/setup/limit-screen.tsx'
import { Card } from '@/setup/parts.tsx'
import { ProblemCard } from '@/setup/problem-card.tsx'
import { TokenForm } from '@/setup/token-form.tsx'
import { waitText } from '@/setup/waits.ts'

type StepState = 'done' | 'running' | 'blocked' | 'waiting' | 'later'

function stateOf(id: StepId, status: SetupStatus, done: readonly StepId[]): StepState {
    if (
        (status.kind === 'running' || status.kind === 'waiting' || status.kind === 'blocked') &&
        status.step === id
    ) {
        return status.kind
    }
    return done.includes(id) ? 'done' : 'later'
}

const ICONS: Record<StepState, ReactNode> = {
    done: <Check size={18} className="text-success" />,
    running: <LoaderCircle size={18} className="animate-spin text-accent" />,
    waiting: <LoaderCircle size={18} className="animate-spin text-accent" />,
    blocked: <CircleAlert size={18} className="text-danger" />,
    later: <span className="size-2 rounded-full bg-line-strong" />,
}

function Progress({ status, done }: { status: SetupStatus; done: readonly StepId[] }) {
    return (
        <div className="flex flex-col gap-6">
            <ol aria-label="Steps" className="flex flex-col gap-2">
                {STEPS.map((step) => {
                    const state = stateOf(step.id, status, done)
                    return (
                        <li
                            key={step.id}
                            aria-current={
                                state === 'running' || state === 'waiting' ? 'step' : undefined
                            }
                            className={`flex items-center gap-3 ${state === 'later' ? 'text-muted' : ''}`}
                        >
                            <span className="grid size-5 place-items-center">{ICONS[state]}</span>
                            {step.title}
                        </li>
                    )
                })}
            </ol>
            {status.kind === 'waiting' ? (
                <p role="status" className="text-muted">
                    {waitText(status.wait)}
                </p>
            ) : null}
            {status.kind === 'blocked' ? (
                <ProblemCard key={status.problem.kind} problem={status.problem} />
            ) : null}
        </div>
    )
}

function Running({ children }: { children: (mailbox: Mailbox, notes: SetupNote[]) => ReactNode }) {
    const { status, done } = useSetup()
    const { stage } = useChoices()
    const queued = useQueued()
    const removal = useRemovalState()
    useEffect(() => {
        const idle = setup.getState().status.kind === 'idle'
        if (idle && currentChoices().stage.kind !== 'removing') setup.run()
    }, [])
    if (removal.kind === 'done') return <Removed removal={removal.removal} />
    if (stage.kind === 'removing') return <FinishRemoving removal={stage.removal} />
    if (queued) {
        return (
            <Card title="Setup runs in another tab">
                <p>Setup goes on in this tab when it finishes in the other one.</p>
            </Card>
        )
    }
    if (status.kind === 'done') return children(status.mailbox, status.notes)
    if (status.kind === 'waiting' && status.wait.kind === 'serviceLimit') {
        return <LimitScreen resetsAt={status.wait.resetsAt} />
    }
    return <Progress status={status} done={done} />
}

function nextUtcMidnight() {
    const now = new Date()
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
}

export function WithMailbox({
    children,
}: {
    children: (mailbox: Mailbox, notes: SetupNote[]) => ReactNode
}) {
    const session = useSession()
    if (session.error instanceof ServiceLimitError)
        return <LimitScreen resetsAt={nextUtcMidnight()} />
    if (session.isPending) return <div role="status" aria-label="Loading" className="h-40" />
    if (session.isError) {
        return (
            <Card title="The setup service does not answer">
                <p>{session.error.message}</p>
            </Card>
        )
    }
    if (!session.data.connected) return <TokenForm />
    return <Running>{children}</Running>
}
