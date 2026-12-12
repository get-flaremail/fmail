import type { Health } from '../shared/contract.ts'
import * as api from './cloudflare/api.ts'
import type { PermissionId } from './cloudflare/permissions.ts'
import { CloudflareError, CODES, isCloudflareError } from './cloudflare/request.ts'
import {
    busyOf,
    OtherProviderError,
    providerOf,
    seenOf,
    takeCatchAll,
    targetOf,
    turnOnReceiving,
    turnOnSending,
} from './domains.ts'
import { randomToken, type SetupContext, workerUrlOf } from './host.ts'
import { OfflineError } from './http.ts'
import { type MailEndpoint, MailError } from './mail.ts'
import { mailboxOf } from './mailbox.ts'
import {
    type DomainChoice,
    needsUser,
    retryLater,
    type SetupChoices,
    type SetupWait,
    type ZoneOption,
    type ZoneRef,
} from './model.ts'
import { mailboxName } from './names.ts'

const choices = (ctx: SetupContext) => ctx.host.choices.get()
const update = (ctx: SetupContext, patch: Partial<SetupChoices>) => ctx.host.choices.update(patch)

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function need<T>(permission: PermissionId, call: Promise<T>): Promise<T> {
    try {
        return await call
    } catch (error) {
        if (error instanceof CloudflareError && error.isPermissionError) {
            throw needsUser({ kind: 'missingPermission', permission })
        }
        throw error
    }
}

async function poll<T>(
    ctx: SetupContext,
    {
        wait,
        check,
        everyMs,
        timeoutMs,
    }: { wait: SetupWait; check: () => Promise<T | null>; everyMs: number; timeoutMs: number }
) {
    const deadline = Date.now() + timeoutMs
    try {
        while (true) {
            const result = await check()
            if (result !== null || Date.now() > deadline) return result
            ctx.waiting(wait)
            await sleep(everyMs)
        }
    } finally {
        ctx.waiting(null)
    }
}

export async function checkCredential(ctx: SetupContext) {
    try {
        const accounts = await api.listAccounts(ctx.cf)
        if (accounts.length > 0) return accounts
        throw needsUser({
            kind: 'credentialInvalid',
            message: 'It does not give access to any Cloudflare account.',
        })
    } catch (error) {
        if (error instanceof CloudflareError && [400, 401, 403].includes(error.status)) {
            throw needsUser({ kind: 'credentialInvalid', message: error.message })
        }
        throw error
    }
}

export const checkPlan = (ctx: SetupContext, accountId: api.AccountId) =>
    need('billing', api.getWorkersPlan(ctx.cf, accountId))

export function chooseAccount(ctx: SetupContext, accounts: api.Account[]) {
    const { accountId } = choices(ctx)
    const chosen =
        accounts.find((account) => account.id === accountId) ??
        (accounts.length === 1 ? accounts[0] : null)
    if (!chosen) throw needsUser({ kind: 'chooseAccount', accounts })
    if (chosen.id !== accountId) update(ctx, { accountId: chosen.id })
    return chosen.id
}

const settingsOf = (ctx: SetupContext, accountId: api.AccountId, name: string) =>
    need('workers', api.getWorkerSettings(ctx.cf, accountId, name))

export async function listMailboxes(ctx: SetupContext, accountId: api.AccountId) {
    const workers = await need('workers', api.listWorkers(ctx.cf, accountId))
    const newestFirst = [...workers].sort(
        (a, b) => Date.parse(b.modified_on) - Date.parse(a.modified_on)
    )
    const mailboxes = await Promise.all(
        newestFirst.map(async (worker) =>
            mailboxOf(worker.id, await settingsOf(ctx, accountId, worker.id))
        )
    )
    return mailboxes.filter((mailbox) => mailbox !== null)
}

async function accountMailboxes(ctx: SetupContext, accountId: api.AccountId) {
    const saved = choices(ctx).workerName
    if (saved === null) return { mailboxes: await listMailboxes(ctx, accountId), unused: null }
    const settings = await settingsOf(ctx, accountId, saved)
    const mailbox = mailboxOf(saved, settings)
    if (mailbox) return { mailboxes: [mailbox], unused: null }
    return { mailboxes: await listMailboxes(ctx, accountId), unused: settings ? null : saved }
}

async function zoneOption(ctx: SetupContext, zone: api.Zone) {
    if (zone.status !== 'active')
        return { option: { kind: 'pending', zone } satisfies ZoneOption, rules: [] }
    if (zone.type !== 'full')
        return { option: { kind: 'notFullDns', zone } satisfies ZoneOption, rules: [] }
    try {
        const [rules, catchAll, provider] = await Promise.all([
            api.listRoutingRules(ctx.cf, zone.id),
            api.getCatchAll(ctx.cf, zone.id),
            providerOf(ctx, zone),
        ])
        const option: ZoneOption = provider
            ? { kind: 'otherProvider', zone, provider }
            : { kind: 'ready', zone }
        return { option, rules: [...rules, catchAll] }
    } catch (error) {
        if (error instanceof CloudflareError && error.isPermissionError) {
            return { option: { kind: 'notCovered', zone } satisfies ZoneOption, rules: [] }
        }
        return { option: { kind: 'ready', zone } satisfies ZoneOption, rules: [] }
    }
}

function approvedCatchAll(ctx: SetupContext, zone: ZoneRef, rule: api.RoutingRule) {
    const { workerName, catchAll } = choices(ctx)
    const current = busyOf(rule, workerName)
    if (!current) return null
    const seen = seenOf(rule)
    if (catchAll?.zoneId === zone.id && catchAll.seen === seen) return catchAll.decision
    throw needsUser({ kind: 'existingCatchAll', zone, current, seen })
}

const zoneOf = (domain: DomainChoice): ZoneRef => ({ id: domain.zoneId, name: domain.name })

export async function chooseDomains(ctx: SetupContext, accountId: api.AccountId) {
    const { domains, stage, sending } = choices(ctx)
    if (stage.kind === 'removing') {
        throw needsUser({ kind: 'removalUnfinished', removal: stage.removal })
    }
    if (domains.length > 0 && stage.kind === 'installed') return domains
    if (domains.length > 0 && sending !== null) {
        for (const domain of domains) {
            const zone = zoneOf(domain)
            // biome-ignore lint/performance/noAwaitInLoops: one domain, or a few from before version 15
            const provider = await need('dns', providerOf(ctx, zone))
            if (provider) {
                throw needsUser({ kind: 'otherMailProvider', accountId, zone, provider })
            }
            approvedCatchAll(
                ctx,
                zone,
                await need('routingRules', api.getCatchAll(ctx.cf, zone.id))
            )
        }
        return domains
    }

    const zones = await need('zoneRead', api.listZones(ctx.cf, accountId))
    if (zones.length === 0) throw needsUser({ kind: 'noDomains', accountId })
    const [options, { mailboxes }] = await Promise.all([
        Promise.all(zones.map((zone) => zoneOption(ctx, zone))),
        accountMailboxes(ctx, accountId),
    ])

    for (const { workerName } of mailboxes) {
        const adopted = options
            .filter(({ rules }) => rules.some((rule) => targetOf(rule, workerName).kind === 'app'))
            .map(({ option }) => ({ zoneId: option.zone.id, name: option.zone.name }))
        if (adopted.length > 0) {
            update(ctx, { workerName, domains: adopted, stage: { kind: 'installed' } })
            return adopted
        }
    }
    throw needsUser({
        kind: 'chooseDomain',
        accountId,
        zones: options.map(({ option }) => option),
    })
}

export interface MailboxChoice {
    workerName: string
    bucket: string
    installed: boolean
}

export async function findMailbox(
    ctx: SetupContext,
    accountId: api.AccountId,
    domains: DomainChoice[]
): Promise<MailboxChoice> {
    const { mailboxes, unused } = await accountMailboxes(ctx, accountId)
    const [domain] = domains
    const target =
        mailboxes.length > 1 && domain
            ? targetOf(await need('routingRules', api.getCatchAll(ctx.cf, domain.zoneId)), null)
            : null
    const delivered = target?.kind === 'worker' ? target.name : null
    const mailbox = mailboxes.find((item) => item.workerName === delivered) ?? mailboxes[0]
    const { stage, workerName: saved } = choices(ctx)
    if (mailbox) {
        if (mailbox.workerName !== saved) update(ctx, { workerName: mailbox.workerName })
        return { ...mailbox, installed: true }
    }
    if (stage.kind === 'installed') {
        throw needsUser({ kind: 'mailboxGone', workerName: saved ?? '' })
    }
    const workerName = unused ?? mailboxName(ctx.host, domain?.name ?? '')
    if (workerName !== unused) update(ctx, { workerName })
    return { workerName, bucket: workerName, installed: false }
}

const BUCKET_NAME_BLOCKED = /blocked until (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/u

export async function ensureBucket(ctx: SetupContext, accountId: api.AccountId, name: string) {
    try {
        const bucket = await need('r2', api.getBucket(ctx.cf, accountId, name))
        if (!bucket) await need('r2', api.createBucket(ctx.cf, accountId, name))
    } catch (error) {
        if (isCloudflareError(error, CODES.r2Disabled)) {
            throw needsUser({ kind: 'r2Off', accountId })
        }
        // after a bucket is deleted, its name is blocked for a minute
        const blockedUntil =
            error instanceof CloudflareError
                ? error.message.match(BUCKET_NAME_BLOCKED)?.[1]
                : undefined
        if (blockedUntil) {
            const until = Date.parse(blockedUntil)
            throw retryLater(
                { kind: 'bucketNameBlocked', until },
                Math.max(until - Date.now(), 0) + 2000
            )
        }
        throw error
    }
}

export async function ensureWorker(
    ctx: SetupContext,
    accountId: api.AccountId,
    mailbox: MailboxChoice
) {
    const { workerName: name, bucket } = mailbox
    if (!mailbox.installed) {
        await need(
            'workers',
            ctx.host.uploadWorker({ accountId, name, bucket, firstInstall: true })
        )
        return name
    }
    const secrets = await need('workers', api.listWorkerSecrets(ctx.cf, accountId, name))
    if (!secrets.some((secret) => secret.name === 'SIGNING_KEY')) {
        const secret = { name: 'SIGNING_KEY', text: randomToken(ctx.host) }
        await need('workers', api.putWorkerSecret(ctx.cf, accountId, name, secret))
    }
    return name
}

const NOT_SUBDOMAIN = /[^a-z0-9]/gu

async function createSubdomain(ctx: SetupContext, accountId: api.AccountId) {
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
        const candidate = `mail-${randomToken(ctx.host, 4).toLowerCase().replace(NOT_SUBDOMAIN, '')}`
        try {
            const { subdomain } = await need(
                'workers',
                api.createWorkersSubdomain(ctx.cf, accountId, candidate)
            )
            return subdomain ?? candidate
        } catch (error) {
            if (!(error instanceof CloudflareError)) throw error
            lastError = error
        }
    }
    throw lastError
}

export async function ensureUrl(ctx: SetupContext, accountId: api.AccountId, workerName: string) {
    const subdomain =
        (await need('workers', api.getWorkersSubdomain(ctx.cf, accountId))) ??
        (await createSubdomain(ctx, accountId))
    if (!(await need('workers', api.getWorkerUrlEnabled(ctx.cf, accountId, workerName)))) {
        await need('workers', api.enableWorkerUrl(ctx.cf, accountId, workerName))
    }
    return workerUrlOf(ctx.host, { name: workerName, subdomain })
}

// a browser cannot read Cloudflare's own error page, which comes without CORS headers
const notYet = (error: unknown) =>
    (error instanceof MailError && error.code === 'unreachable') || error instanceof OfflineError

// A new Worker or workers.dev name can take a while to answer
export async function workerHealth(ctx: SetupContext, url: string, timeoutMs: number) {
    const health = await poll(ctx, {
        wait: { kind: 'workerStarting' },
        check: async () => {
            try {
                return await ctx.mail.health(url)
            } catch (error) {
                if (notYet(error)) return null
                throw error
            }
        },
        everyMs: 3000,
        timeoutMs,
    })
    if (!health) throw new Error('The mail Worker did not answer on workers.dev')
    return health
}

export interface Install {
    accountId: api.AccountId
    workerName: string
    bucket: string
    url: string
}

type Release = SetupContext['host']['release']

function needsUpload(release: Release, health: Health) {
    if (health.version !== release.worker) return health.version < release.worker
    return release.web !== null && health.web !== release.web
}

const isCurrent = (release: Release, health: Health) =>
    health.version >= release.worker && (release.web === null || health.web === release.web)

export async function upgradeWorker(ctx: SetupContext, install: Install, health: Health) {
    const { release } = ctx.host
    if (!needsUpload(release, health)) return
    const { accountId, workerName: name, bucket } = install
    await need('workers', ctx.host.uploadWorker({ accountId, name, bucket, firstInstall: false }))
    const upgraded = await poll(ctx, {
        wait: { kind: 'workerStarting' },
        check: async () => {
            try {
                return isCurrent(release, await ctx.mail.health(install.url)) ? true : null
            } catch (error) {
                if (notYet(error)) return null
                throw error
            }
        },
        everyMs: 3000,
        timeoutMs: 60_000,
    })
    if (!upgraded) {
        throw new Error('The mail Worker did not start its new version in time. Try again.')
    }
}

export async function connect(ctx: SetupContext, install: Install): Promise<MailEndpoint> {
    const { url } = install
    const token = await ctx.host.device.read()
    if (token) {
        try {
            await ctx.mail.status({ url, token })
            return { url, token }
        } catch (error) {
            if (!(error instanceof MailError && error.status === 401)) throw error
        }
    }
    const secret = randomToken(ctx.host)
    const enrollSecret = { name: 'ENROLL_SECRET', text: secret }
    await need(
        'workers',
        api.putWorkerSecret(ctx.cf, install.accountId, install.workerName, enrollSecret)
    )
    const enrolled = await poll(ctx, {
        wait: { kind: 'workerStarting' },
        check: async () => {
            try {
                return await ctx.mail.enroll(url, secret, ctx.host.deviceInfo)
            } catch (error) {
                // a new secret takes a few seconds to reach the Worker
                if (error instanceof MailError && error.code === 'enrollment_invalid') return null
                if (notYet(error)) return null
                throw error
            }
        },
        everyMs: 2000,
        timeoutMs: 60_000,
    })
    if (!enrolled) throw new Error('The mail Worker did not accept this device')
    await ctx.host.device.save(enrolled.token, url)
    return { url, token: enrolled.token }
}

export async function ensureDevice(ctx: SetupContext, install: Install) {
    await upgradeWorker(ctx, install, await workerHealth(ctx, install.url, 180_000))
    return connect(ctx, install)
}

const isRoutingReady = (routing: api.Routing) => routing.enabled && routing.status === 'ready'

export async function ensureRouting(
    ctx: SetupContext,
    accountId: api.AccountId,
    domain: DomainChoice
) {
    const zone = zoneOf(domain)
    if (isRoutingReady(await need('zoneSettings', api.getEmailRouting(ctx.cf, zone.id)))) return
    try {
        await need('zoneSettings', turnOnReceiving(ctx, zone))
    } catch (error) {
        if (error instanceof OtherProviderError) {
            const { provider } = error
            throw needsUser({ kind: 'otherMailProvider', accountId, zone, provider })
        }
        if (error instanceof CloudflareError && !error.isPermissionError) {
            throw needsUser({ kind: 'routingFailed', accountId, zone, message: error.message })
        }
        throw error
    }
    let status = 'off'
    const ready = await poll(ctx, {
        wait: { kind: 'routingStarting', domain: zone.name },
        check: async () => {
            const routing = await api.getEmailRouting(ctx.cf, zone.id)
            status = routing.status ?? status
            return isRoutingReady(routing) ? true : null
        },
        everyMs: 3000,
        timeoutMs: 45_000,
    })
    if (!ready) {
        throw needsUser({
            kind: 'routingFailed',
            accountId,
            zone,
            message: `Cloudflare reports it as ${status}.`,
        })
    }
}

export async function ensureSending(
    ctx: SetupContext,
    accountId: api.AccountId,
    domain: DomainChoice
) {
    const zone = zoneOf(domain)
    const sendingDomains = await need('sending', api.listSendingDomains(ctx.cf, zone.id))
    if (sendingDomains.some((item) => item.name === zone.name && item.enabled)) return true
    const { stage, sending } = choices(ctx)
    if (stage.kind !== 'installing' || !sending) return false
    try {
        await need('sending', turnOnSending(ctx, zone))
        return true
    } catch (error) {
        if (error instanceof OtherProviderError) {
            const { provider } = error
            throw needsUser({ kind: 'otherMailProvider', accountId, zone, provider })
        }
        if (error instanceof CloudflareError)
            throw needsUser({ kind: 'sendingFailed', zone, message: error.message })
        throw error
    }
}

export async function ensureRules(
    ctx: SetupContext,
    endpoint: MailEndpoint,
    workerName: string,
    domain: DomainChoice
) {
    const zone = zoneOf(domain)
    const rule = await need('routingRules', api.getCatchAll(ctx.cf, zone.id))
    if (targetOf(rule, workerName).kind === 'app') return
    const decision = approvedCatchAll(ctx, zone, rule)
    await need(
        'routingRules',
        takeCatchAll(ctx, endpoint, {
            zone,
            rule,
            workerName,
            copyTo: decision?.kind === 'appAndForward' ? decision.to : null,
        })
    )
}

export async function tellDomains(
    ctx: SetupContext,
    endpoint: MailEndpoint,
    domains: DomainChoice[]
) {
    await ctx.mail.changeMailbox(endpoint, { domains: domains.map((domain) => domain.name) })
}

// On the free plan, mail goes out only to verified addresses
export async function isVerifiedOnly(ctx: SetupContext, accountId: api.AccountId) {
    const limits = await need('sending', api.getSendingLimits(ctx.cf, accountId))
    return limits.recipient_mode === 'verified_only'
}
