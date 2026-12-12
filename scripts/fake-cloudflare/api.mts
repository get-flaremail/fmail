import type { RouteName } from '@flaremail/worker/setup/cloudflare/routes'
import {
    account,
    accountName,
    type Binding,
    type Destination,
    type DnsRecord,
    hex,
    type Rule,
    type Zone,
    zoneById,
} from './account.mts'
import * as runtime from './runtime.mts'

export interface Reply {
    // 204: no body at all, as Cloudflare answers some deletes
    status?: number
    result?: unknown
    // null where Cloudflare sends null
    errors?: { code: number; message: string }[] | null
    // a list's page: total_pages only where Cloudflare sends it
    resultInfo?: {
        page: number
        per_page: number
        count: number
        total_count: number
        total_pages?: number
    }
}

export interface Call {
    params: Record<string, string>
    account: string
    url: URL
    request: Request
}

export type Handler = (call: Call) => Reply | Promise<Reply>

export const fail = (status: number, code: number, message: string): Reply => ({
    status,
    errors: [{ code, message }],
})

const NO_ZONE = fail(
    404,
    7003,
    'Could not route to /zones: perhaps your object identifier is invalid?'
)
const NO_WORKER = fail(404, 10_007, 'This Worker does not exist on your account.')
const NO_BUCKET = fail(404, 10_006, 'The specified bucket does not exist.')
const NO_SUBDOMAIN = fail(404, 10_007, 'This account does not have a workers.dev subdomain.')
const R2_OFF = fail(403, 10_042, 'Please enable R2 through the Cloudflare Dashboard.')

function paged<T>(call: Call, items: readonly T[], input: { max: number; totalPages: boolean }) {
    const asked = Number(call.url.searchParams.get('per_page')) || 20
    const perPage = Math.min(asked, input.max)
    const page = Math.max(Number(call.url.searchParams.get('page')) || 1, 1)
    const result = items.slice((page - 1) * perPage, page * perPage)
    const totalPages = Math.max(Math.ceil(items.length / perPage), 1)
    return {
        result,
        resultInfo: {
            page,
            per_page: perPage,
            count: result.length,
            total_count: items.length,
            ...(input.totalPages ? { total_pages: totalPages } : {}),
        },
    } satisfies Reply
}

async function body(call: Call): Promise<Record<string, unknown>> {
    try {
        const value: unknown = await call.request.json()
        return typeof value === 'object' && value !== null ? { ...value } : {}
    } catch {
        return {}
    }
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

function withZone(call: Call, answer: (zone: Zone) => Reply | Promise<Reply>) {
    const zone = zoneById(call.params.zone ?? '')
    if (!zone) return NO_ZONE
    return zone.account === call.account ? answer(zone) : fail(403, 10_000, 'Authentication error')
}

function withAccount(call: Call, answer: () => Reply | Promise<Reply>) {
    return call.params.account === call.account
        ? answer()
        : fail(403, 10_000, 'Authentication error')
}

const withR2 = (call: Call, answer: () => Reply | Promise<Reply>) =>
    withAccount(call, () => (account.r2 ? answer() : R2_OFF))

function workerIn(call: Call) {
    const worker = account.workers.get(call.params.worker ?? '')
    return worker?.account === call.params.account ? worker : undefined
}

function routingRecords(zone: Zone): Omit<DnsRecord, 'id'>[] {
    return [
        { type: 'MX', name: zone.name, content: 'route1.mx.cloudflare.net', priority: 13 },
        { type: 'MX', name: zone.name, content: 'route2.mx.cloudflare.net', priority: 86 },
        { type: 'MX', name: zone.name, content: 'route3.mx.cloudflare.net', priority: 24 },
        { type: 'TXT', name: zone.name, content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"' },
        {
            type: 'TXT',
            name: `cf2024-1._domainkey.${zone.name}`,
            content:
                '"v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAstandin"',
        },
    ]
}

function sendingRecords(zone: Zone): Omit<DnsRecord, 'id'>[] {
    return [
        {
            type: 'MX',
            name: `cf-bounce.${zone.name}`,
            content: 'route1.mx.cloudflare.net',
            priority: 10,
        },
        {
            type: 'TXT',
            name: `cf-bounce.${zone.name}`,
            content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"',
        },
        {
            type: 'TXT',
            name: `cf2025._domainkey.${zone.name}`,
            content: '"v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsending"',
        },
    ]
}

const dnsAnswer = (record: DnsRecord) => ({
    id: record.id,
    type: record.type,
    name: record.name,
    content: record.content,
    ...(record.priority === undefined ? {} : { priority: record.priority }),
    proxied: false,
    ttl: 1,
})

const bindingAnswer = ({ text: _hidden, ...binding }: Binding) => binding

const routingAnswer = (zone: Zone) => ({
    id: zone.id,
    tag: zone.id,
    name: zone.name,
    enabled: zone.routing.enabled,
    status: zone.routing.enabled && Date.now() >= zone.routing.readyAt ? 'ready' : 'unconfigured',
})

function workerOf(rule: Rule) {
    const action = rule.actions.find((item) => item.type === 'worker')
    return rule.enabled ? (action?.value?.[0] ?? null) : null
}

function ruleFor(address: string) {
    const domain = address.slice(address.lastIndexOf('@') + 1)
    const zone = account.zones.find((item) => item.name === domain)
    if (!zone?.routing.enabled) return null
    return (
        zone.rules.find((rule) =>
            rule.matchers.some((matcher) => matcher.type === 'literal' && matcher.value === address)
        ) ?? zone.catchAll
    )
}

async function sendVerification(destination: Destination) {
    const rule = ruleFor(destination.email)
    const worker = account.workers.get((rule && workerOf(rule)) ?? '')
    if (!(worker && runtime.isRunning(worker.runtimeFolder))) return
    const link = `https://dash.cloudflare.com/email_fwdr/verify?token=${destination.token}`
    const raw = [
        'From: Cloudflare <noreply@notify.cloudflare.com>',
        `To: <${destination.email}>`,
        'Subject: [Cloudflare]: Verify your email address',
        `Message-ID: <verify-${destination.id}@notify.cloudflare.com>`,
        `Date: ${new Date().toUTCString()}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        `Please verify ${destination.email} as a destination address for Email Routing:`,
        '',
        link,
        '',
    ].join('\r\n')
    await runtime.deliver(
        worker.runtimeFolder,
        { from: 'noreply@notify.cloudflare.com', to: destination.email },
        raw
    )
}

export function verifyDestination(token: string) {
    const destination = account.destinations.find((item) => item.token === token)
    if (!destination) return false
    destination.verified ??= new Date().toISOString()
    return true
}

const isWorkerAction = (action: unknown) =>
    typeof action === 'object' && action !== null && Reflect.get(action, 'type') === 'worker'

function invalidRule(input: Record<string, unknown>) {
    const actions = Array.isArray(input.actions) ? input.actions : []
    for (const action of actions.filter(isWorkerAction)) {
        const value: unknown = Reflect.get(action, 'value')
        const name = Array.isArray(value) ? text(value[0]) : ''
        if (!account.workers.has(name)) return fail(400, 2020, `Worker ${name} does not exist`)
    }
    return null
}

function ruleFrom(input: Record<string, unknown>, base: Rule): Rule {
    return {
        ...base,
        name: text(input.name),
        enabled: input.enabled !== false,
        matchers: Array.isArray(input.matchers) ? input.matchers : base.matchers,
        actions: Array.isArray(input.actions) ? input.actions : base.actions,
    }
}

export const handlers: Partial<Record<RouteName, Handler>> = {
    listAccounts: (call) => ({ result: [{ id: call.account, name: accountName(call.account) }] }),
    listSubscriptions: (call) => withAccount(call, () => ({ result: [] })),
    listZones: (call) => {
        const owner = call.url.searchParams.get('account.id')
        const zones = account.zones
            .filter((zone) => zone.account === call.account && (!owner || owner === zone.account))
            .sort((a, b) => a.name.localeCompare(b.name))
        const answers = zones.map((zone) => ({
            id: zone.id,
            name: zone.name,
            status: zone.status,
            type: zone.type,
            account: { id: zone.account, name: accountName(zone.account) },
        }))
        return paged(call, answers, { max: 50, totalPages: true })
    },

    listDnsRecords: (call) =>
        withZone(call, (zone) => {
            const type = call.url.searchParams.get('type')
            const name = call.url.searchParams.get('name')
            const records = zone.dns.filter(
                (record) => (!type || record.type === type) && (!name || record.name === name)
            )
            return paged(call, records.map(dnsAnswer), { max: 5000, totalPages: true })
        }),
    createDnsRecord: (call) =>
        withZone(call, async (zone) => {
            const input = await body(call)
            const record: DnsRecord = {
                id: hex(16),
                type: text(input.type),
                name: text(input.name),
                content: text(input.content),
                ...(typeof input.priority === 'number' ? { priority: input.priority } : {}),
            }
            zone.dns.push(record)
            return { result: dnsAnswer(record) }
        }),
    deleteDnsRecord: (call) =>
        withZone(call, (zone) => {
            const record = zone.dns.find((item) => item.id === call.params.id)
            if (!record) return fail(404, 81_044, 'Record does not exist.')
            if (record.owner) return fail(400, 81_053, 'This record is managed by Cloudflare.')
            zone.dns = zone.dns.filter((item) => item !== record)
            return { result: { id: record.id } }
        }),

    createBucket: (call) =>
        withR2(call, async () => {
            const name = text((await body(call)).name)
            if (account.buckets.has(name)) {
                return fail(409, 10_004, 'The bucket you tried to create already exists.')
            }
            const bucket = { name, creation_date: new Date().toISOString() }
            account.buckets.set(name, bucket)
            return { result: bucket }
        }),
    getBucket: (call) =>
        withR2(call, () => {
            const bucket = account.buckets.get(call.params.bucket ?? '')
            return bucket ? { result: bucket } : NO_BUCKET
        }),
    deleteBucket: (call) =>
        withR2(call, async () => {
            const name = call.params.bucket ?? ''
            if (!account.buckets.has(name)) return NO_BUCKET
            if ((await bucketKeys(name)).length > 0) {
                return fail(409, 10_008, 'The bucket you tried to delete is not empty.')
            }
            account.buckets.delete(name)
            return { result: {} }
        }),
    listBucketObjects: (call) =>
        withR2(call, async () => {
            const name = call.params.bucket ?? ''
            if (!account.buckets.has(name)) return NO_BUCKET
            return { result: (await bucketKeys(name)).map((key) => ({ key })) }
        }),
    deleteBucketObject: (call) =>
        withR2(call, async () => {
            const name = call.params.bucket ?? ''
            const worker = runningWorkerOf(name)
            if (worker) {
                await fetch(runtime.explorer(worker, `${name}/objects/${call.params.key}`), {
                    method: 'DELETE',
                })
            }
            return { result: {} }
        }),

    getWorkersSubdomain: (call) =>
        withAccount(call, () =>
            account.subdomain ? { result: { subdomain: account.subdomain } } : NO_SUBDOMAIN
        ),
    createWorkersSubdomain: (call) =>
        withAccount(call, async () => {
            account.subdomain = text((await body(call)).subdomain)
            return { result: { subdomain: account.subdomain } }
        }),
    listWorkers: (call) =>
        withAccount(call, () => ({
            result: [...account.workers.values()]
                .filter((worker) => worker.account === call.params.account)
                .map((worker) => ({
                    id: worker.name,
                    handlers: ['email', 'fetch'],
                    created_on: worker.createdOn,
                    modified_on: worker.modifiedOn,
                })),
        })),
    getWorkerSettings: (call) =>
        withAccount(call, () => {
            const worker = workerIn(call)
            if (!worker) return NO_WORKER
            return {
                result: {
                    bindings: worker.bindings.map(bindingAnswer),
                    compatibility_date: worker.compatibilityDate,
                },
            }
        }),
    listWorkerSecrets: (call) =>
        withAccount(call, () => {
            const worker = workerIn(call)
            if (!worker) return NO_WORKER
            const secrets = worker.bindings.filter((binding) => binding.type === 'secret_text')
            return { result: secrets.map((secret) => ({ name: secret.name, type: secret.type })) }
        }),
    putWorkerSecret: (call) =>
        withAccount(call, async () => {
            const worker = workerIn(call)
            if (!worker) return NO_WORKER
            const input = await body(call)
            const secret = { type: 'secret_text', name: text(input.name), text: text(input.text) }
            worker.bindings = [
                ...worker.bindings.filter((binding) => binding.name !== secret.name),
                secret,
            ]
            // a new secret is a new version of the Worker
            worker.modifiedOn = new Date().toISOString()
            runtime.deploy(deploymentOf(worker))
            return { result: { name: secret.name, type: secret.type } }
        }),
    getWorkerUrl: (call) =>
        withAccount(call, () => {
            const worker = workerIn(call)
            if (!worker) return NO_WORKER
            return { result: { enabled: worker.urlEnabled, previews_enabled: false } }
        }),
    enableWorkerUrl: (call) =>
        withAccount(call, async () => {
            const worker = workerIn(call)
            if (!worker) return NO_WORKER
            worker.urlEnabled = (await body(call)).enabled === true
            return { result: { enabled: worker.urlEnabled, previews_enabled: false } }
        }),
    deleteWorker: (call) =>
        withAccount(call, async () => {
            const worker = workerIn(call)
            if (!worker) return NO_WORKER
            account.workers.delete(worker.name)
            await runtime.remove(worker.runtimeFolder)
            return { result: null }
        }),
    startFileUpload: (call) =>
        withAccount(call, async () => {
            const input = await body(call)
            const manifest: Record<string, { hash: string; size: number }> = {}
            if (typeof input.manifest === 'object' && input.manifest !== null) {
                for (const [file, entry] of Object.entries(input.manifest)) {
                    const hash =
                        typeof entry === 'object' && entry ? Reflect.get(entry, 'hash') : ''
                    const size = typeof entry === 'object' && entry ? Reflect.get(entry, 'size') : 0
                    manifest[file] = { hash: text(hash), size: Number(size) }
                }
            }
            const missing = new Set(
                Object.values(manifest)
                    .map((entry) => entry.hash)
                    .filter((hash) => !account.files.has(hash))
            )
            const id = hex(16)
            const upload = { manifest, missing, done: `files-done-${id}` }
            account.fileUploads.set(`files-upload-${id}`, upload)
            account.fileUploads.set(upload.done, upload)
            return missing.size === 0
                ? { result: { jwt: upload.done, buckets: [] } }
                : { result: { jwt: `files-upload-${id}`, buckets: [[...missing]] } }
        }),

    getEmailRouting: (call) => withZone(call, (zone) => ({ result: routingAnswer(zone) })),
    getRoutingDns: (call) => withZone(call, (zone) => ({ result: routingRecords(zone) })),
    enableEmailRouting: (call) =>
        withZone(call, (zone) => {
            const others = zone.dns.filter(
                (record) =>
                    record.type === 'MX' &&
                    record.name === zone.name &&
                    !record.content.endsWith('.mx.cloudflare.net')
            )
            if (others.length > 0) {
                return fail(400, 2008, 'This zone has MX records of another mail provider.')
            }
            if (!zone.routing.enabled) {
                zone.routing = { enabled: true, readyAt: Date.now() + 1500 }
                for (const record of routingRecords(zone)) {
                    zone.dns.push({ ...record, id: hex(16), owner: 'routing' })
                }
            }
            return { result: routingAnswer(zone) }
        }),
    listRoutingRules: (call) =>
        withZone(call, (zone) => paged(call, zone.rules, { max: 50, totalPages: false })),
    createRoutingRule: (call) =>
        withZone(call, async (zone) => {
            const input = await body(call)
            const invalid = invalidRule(input)
            if (invalid) return invalid
            const id = hex(16)
            const base = {
                id,
                tag: id,
                name: '',
                enabled: true,
                priority: 0,
                matchers: [],
                actions: [],
            }
            const rule = ruleFrom(input, base)
            zone.rules.push(rule)
            return { result: rule }
        }),
    getRoutingRule: (call) =>
        withZone(call, (zone) => {
            if (call.params.id === 'catch_all') return { result: zone.catchAll }
            const rule = zone.rules.find((item) => item.id === call.params.id)
            return rule ? { result: rule } : fail(404, 2020, 'Rule not found')
        }),
    updateRoutingRule: (call) =>
        withZone(call, async (zone) => {
            const input = await body(call)
            const invalid = invalidRule(input)
            if (invalid) return invalid
            if (call.params.id === 'catch_all') {
                zone.catchAll = ruleFrom(input, zone.catchAll)
                return { result: zone.catchAll }
            }
            const index = zone.rules.findIndex((item) => item.id === call.params.id)
            const current = zone.rules[index]
            if (!current) return fail(404, 2020, 'Rule not found')
            const rule = ruleFrom(input, current)
            zone.rules[index] = rule
            return { result: rule }
        }),
    deleteRoutingRule: (call) =>
        withZone(call, (zone) => {
            const rule = zone.rules.find((item) => item.id === call.params.id)
            if (!rule) return fail(404, 2020, 'Rule not found')
            zone.rules = zone.rules.filter((item) => item !== rule)
            return { result: rule }
        }),
    listDestinations: (call) =>
        withAccount(call, () =>
            paged(
                call,
                account.destinations.map(({ token: _link, ...destination }) => destination),
                { max: 50, totalPages: false }
            )
        ),
    createDestination: (call) =>
        withAccount(call, async () => {
            const email = text((await body(call)).email).toLowerCase()
            if (account.destinations.some((item) => item.email === email)) {
                return fail(409, 2033, 'This destination address already exists.')
            }
            const destination: Destination = {
                id: hex(16),
                email,
                verified: null,
                created: new Date().toISOString(),
                token: hex(24),
            }
            account.destinations.push(destination)
            await sendVerification(destination)
            const { token: _link, ...answer } = destination
            return { result: answer }
        }),
    deleteDestination: (call) =>
        withAccount(call, () => {
            const before = account.destinations.length
            account.destinations = account.destinations.filter((item) => item.id !== call.params.id)
            return before === account.destinations.length
                ? fail(404, 2020, 'Destination not found')
                : { result: null }
        }),

    listSendingDomains: (call) => withZone(call, (zone) => ({ result: zone.sending })),
    onboardSendingDomain: (call) =>
        withZone(call, async (zone) => {
            const name = text((await body(call)).name)
            if (name !== zone.name)
                return fail(
                    400,
                    1001,
                    'Email Sending can only be turned on for the domain itself, not for one of its subdomains.'
                )
            const existing = zone.sending.find((item) => item.name === name)
            if (existing) return { result: existing }
            const domain = { id: hex(16), name, enabled: true }
            zone.sending.push(domain)
            for (const record of sendingRecords(zone)) {
                zone.dns.push({ ...record, id: hex(16), owner: `sending:${domain.id}` })
            }
            const dmarc = zone.dns.some((record) => record.name === `_dmarc.${zone.name}`)
            if (!dmarc) {
                const content = 'v=DMARC1; p=reject;'
                zone.dns.push({ id: hex(16), type: 'TXT', name: `_dmarc.${zone.name}`, content })
            }
            return { result: domain }
        }),
    removeSendingDomain: (call) =>
        withZone(call, (zone) => {
            const domain = zone.sending.find((item) => item.id === call.params.id)
            if (!domain) return fail(404, 1002, 'Sending domain not found')
            zone.sending = zone.sending.filter((item) => item !== domain)
            zone.dns = zone.dns.filter((record) => record.owner !== `sending:${domain.id}`)
            return { result: null }
        }),
    getSendingDns: (call) =>
        withZone(call, (zone) =>
            zone.sending.some((item) => item.id === call.params.id)
                ? { result: sendingRecords(zone) }
                : fail(404, 1002, 'Sending domain not found')
        ),
    getSendingLimits: (call) =>
        withAccount(call, () => ({
            result: {
                quota: { value: 1000, unit: 'day' },
                usage: { sent: 0 },
                recipient_mode: account.recipientMode,
            },
        })),
}

function runningWorkerOf(bucket: string) {
    for (const worker of account.workers.values()) {
        const binds = worker.bindings.some((binding) => binding.bucket_name === bucket)
        if (binds && runtime.isRunning(worker.runtimeFolder)) return worker.runtimeFolder
    }
    return null
}

async function bucketKeys(bucket: string): Promise<string[]> {
    const worker = runningWorkerOf(bucket)
    if (!worker) return []
    try {
        const response = await fetch(runtime.explorer(worker, `${bucket}/objects?per_page=1000`))
        const answer: unknown = await response.json()
        const result: unknown = Reflect.get(Object(answer), 'result')
        return Array.isArray(result)
            ? result.map((item) => text(Reflect.get(Object(item), 'key')))
            : []
    } catch {
        return []
    }
}

export function deploymentOf(worker: {
    runtimeFolder: string
    module: string
    compatibilityDate: string
    bindings: Binding[]
    files: Map<string, string> | null
    filesConfig: Record<string, unknown>
}): runtime.Deployment {
    const of = (type: string) =>
        Object.fromEntries(
            worker.bindings
                .filter((binding) => binding.type === type)
                .map((binding) => [binding.name, binding.text ?? ''])
        )
    const bucket = worker.bindings.find((binding) => binding.type === 'r2_bucket')?.bucket_name
    const files = worker.files
        ? new Map(
              [...worker.files].map(([file, hash]) => [
                  file,
                  account.files.get(hash) ?? Buffer.alloc(0),
              ])
          )
        : null
    return {
        runtimeFolder: worker.runtimeFolder,
        module: worker.module,
        compatibilityDate: worker.compatibilityDate,
        vars: of('plain_text'),
        secrets: of('secret_text'),
        bucket: bucket ?? null,
        files,
        filesConfig: worker.filesConfig,
    }
}
