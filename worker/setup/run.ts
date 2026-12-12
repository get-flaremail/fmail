import { CloudflareError, ServiceLimitError, TokenMissingError } from './cloudflare/request.ts'
import { contextOf, type SetupHost } from './host.ts'
import { OfflineError } from './http.ts'
import { MailError } from './mail.ts'
import {
    type DomainChoice,
    type Mailbox,
    needsUser,
    retryLater,
    type SetupNote,
    type SetupStatus,
    SetupStop,
    type StepId,
} from './model.ts'
import * as steps from './steps.ts'

export interface SetupState {
    status: SetupStatus
    done: StepId[]
}

const MAX_UNREACHABLE_WAITS = 12

function nextUtcMidnight(now: number) {
    const date = new Date(now)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
}

async function eachDomain<T>(domains: DomainChoice[], work: (domain: DomainChoice) => Promise<T>) {
    const results: T[] = []
    for (const domain of domains) results.push(await work(domain))
    return results
}

export function createSetup(host: SetupHost) {
    let state: SetupState = { status: { kind: 'idle' }, done: [] }
    const listeners = new Set<() => void>()
    let running: Promise<void> | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let unreachableWaits = 0

    function set(change: (current: SetupState) => SetupState) {
        state = change(state)
        for (const listener of listeners) listener()
    }

    const ctx = contextOf(host, (wait) =>
        set((current) => {
            const { status } = current
            if (wait && (status.kind === 'running' || status.kind === 'waiting')) {
                return { ...current, status: { kind: 'waiting', step: status.step, wait } }
            }
            if (!wait && status.kind === 'waiting') {
                return { ...current, status: { kind: 'running', step: status.step } }
            }
            return current
        })
    )

    function stopOf(error: unknown) {
        if (error instanceof SetupStop) return error
        if (error instanceof TokenMissingError) return needsUser({ kind: 'tokenMissing' })
        if (error instanceof ServiceLimitError) {
            const resetsAt = nextUtcMidnight(Date.now())
            return retryLater({ kind: 'serviceLimit', resetsAt }, resetsAt - Date.now() + 60_000)
        }
        if (error instanceof MailError && error.code === 'worker_limit') {
            const resetsAt = nextUtcMidnight(Date.now())
            return retryLater({ kind: 'workerLimit', resetsAt }, resetsAt - Date.now() + 60_000)
        }
        if (
            error instanceof MailError &&
            error.code === 'unreachable' &&
            unreachableWaits < MAX_UNREACHABLE_WAITS
        ) {
            unreachableWaits++
            return retryLater({ kind: 'workerStarting' }, 10_000)
        }
        if (error instanceof CloudflareError && error.status === 429)
            return retryLater({ kind: 'rateLimited' }, 60_000)
        if (error instanceof OfflineError) return retryLater({ kind: 'offline' }, 10_000)
        return needsUser({
            kind: 'unexpected',
            message: error instanceof Error ? error.message : String(error),
        })
    }

    async function run() {
        let current: StepId = 'credential'
        async function step<T>(id: StepId, work: () => Promise<T> | T): Promise<T> {
            current = id
            set((previous) => ({ ...previous, status: { kind: 'running', step: id } }))
            const result = await work()
            set((previous) => ({
                ...previous,
                done: previous.done.includes(id) ? previous.done : [...previous.done, id],
            }))
            return result
        }

        try {
            const accounts = await step('credential', () => steps.checkCredential(ctx))
            const accountId = await step('account', async () => {
                const chosen = steps.chooseAccount(ctx, accounts)
                await steps.checkPlan(ctx, chosen)
                return chosen
            })
            const domains = await step('domains', () => steps.chooseDomains(ctx, accountId))
            const installing = host.choices.get().stage.kind === 'installing'
            const found = await step('bucket', async () => {
                const chosen = await steps.findMailbox(ctx, accountId, domains)
                await steps.ensureBucket(ctx, accountId, chosen.bucket)
                return chosen
            })
            const workerName = await step('worker', () => steps.ensureWorker(ctx, accountId, found))
            const url = await step('url', () => steps.ensureUrl(ctx, accountId, workerName))
            const install = { accountId, workerName, bucket: found.bucket, url }
            const endpoint = await step('device', () => steps.ensureDevice(ctx, install))
            await step('routing', () =>
                installing
                    ? eachDomain(domains, (domain) => steps.ensureRouting(ctx, accountId, domain))
                    : undefined
            )
            const sending = await step('sending', async () => ({
                enabled: await eachDomain(domains, (domain) =>
                    steps.ensureSending(ctx, accountId, domain)
                ),
                verifiedOnly: await steps.isVerifiedOnly(ctx, accountId),
            }))
            await step('rules', async () => {
                if (installing) {
                    await eachDomain(domains, (domain) =>
                        steps.ensureRules(ctx, endpoint, workerName, domain)
                    )
                }
                await steps.tellDomains(ctx, endpoint, domains)
            })
            const notes: SetupNote[] = sending.verifiedOnly ? [{ kind: 'verifiedOnly' }] : []
            const skipped = domains
                .filter((_, index) => !sending.enabled[index])
                .map((domain) => domain.name)
            if (skipped.length > 0) notes.push({ kind: 'sendingSkipped', domains: skipped })

            if (installing) {
                host.choices.update({ stage: { kind: 'installed' }, sending: null, catchAll: null })
            }
            const mailbox: Mailbox = { ...install, domains }
            set((previous) => ({ ...previous, status: { kind: 'done', notes, mailbox } }))
            unreachableWaits = 0
        } catch (error) {
            stop(error, current)
        }
    }

    function stop(error: unknown, step: StepId) {
        const { reason } = stopOf(error)
        if (reason.kind === 'problem') {
            unreachableWaits = 0
            set(({ done }) => ({
                status: { kind: 'blocked', step, problem: reason.problem },
                done: done.filter((id) => id !== step),
            }))
        } else {
            set((previous) => ({
                ...previous,
                status: { kind: 'waiting', step, wait: reason.wait },
            }))
            retryTimer = setTimeout(runSetup, reason.retryInMs)
        }
    }

    function cancelRetry() {
        if (retryTimer !== undefined) clearTimeout(retryTimer)
        retryTimer = undefined
    }

    const runner = host.runner ?? ((work: () => Promise<void>) => work())

    function runSetup() {
        cancelRetry()
        running ??= runner(run)
            .catch((error: unknown) => stop(error, 'credential'))
            .finally(() => {
                running = null
            })
        return running
    }

    return {
        run: runSetup,
        stop: cancelRetry,
        reset: () => {
            cancelRetry()
            unreachableWaits = 0
            set(() => ({ status: { kind: 'idle' }, done: [] }))
        },
        getState: () => state,
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        context: ctx,
    }
}

export type Setup = ReturnType<typeof createSetup>

export async function locateMailbox(host: SetupHost, mailbox: Mailbox): Promise<Mailbox | null> {
    const ctx = contextOf(host)
    const mailboxes = await steps.listMailboxes(ctx, mailbox.accountId)
    const found = mailboxes.find((each) => each.bucket === mailbox.bucket)
    if (!found) return null
    const url = await steps.ensureUrl(ctx, mailbox.accountId, found.workerName)
    return { ...mailbox, url, workerName: found.workerName }
}

const setupDeployed = (mailbox: Mailbox) => mailbox.url.startsWith('https://')

export async function upgradeInstalledWorker(host: SetupHost, mailbox: Mailbox) {
    if (!setupDeployed(mailbox)) return
    const ctx = contextOf(host)
    try {
        await steps.upgradeWorker(ctx, mailbox, await ctx.mail.health(mailbox.url))
    } catch {}
}
