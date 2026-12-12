import { randomBytes } from 'node:crypto'

export interface DnsRecord {
    id: string
    type: string
    name: string
    content: string
    priority?: number
    // Email Routing and Email Sending add records of their own, which only they change
    owner?: 'routing' | `sending:${string}`
}

export interface Matcher {
    type: string
    field?: string
    value?: string
}

export interface Action {
    type: string
    value?: string[]
}

export interface Rule {
    id: string
    tag: string
    name: string
    enabled: boolean
    priority: number
    matchers: Matcher[]
    actions: Action[]
}

export interface Zone {
    id: string
    account: string
    name: string
    status: string
    type: string
    dns: DnsRecord[]
    routing: { enabled: boolean; readyAt: number }
    rules: Rule[]
    catchAll: Rule
    sending: { id: string; name: string; enabled: boolean }[]
}

export interface Binding {
    type: string
    name: string
    class_name?: string
    bucket_name?: string
    text?: string
}

export interface Worker {
    name: string
    account: string
    runtimeFolder: string
    createdOn: string
    modifiedOn: string
    module: string
    compatibilityDate: string
    bindings: Binding[]
    files: Map<string, string> | null
    filesConfig: Record<string, unknown>
    urlEnabled: boolean
}

export interface Destination {
    id: string
    email: string
    verified: string | null
    created: string
    token: string
}

export interface FileUpload {
    manifest: Record<string, { hash: string; size: number }>
    missing: Set<string>
    done: string
}

export const ACCOUNT_ID = 'a'.repeat(32)
export const SECOND_ACCOUNT_ID = 'e'.repeat(32)

export const accountOfToken = (token: string) =>
    token.startsWith('second') ? SECOND_ACCOUNT_ID : ACCOUNT_ID

export const accountName = (id: string) =>
    id === SECOND_ACCOUNT_ID ? 'Works Studio' : 'Lumen Labs'

export const hex = (bytes: number) => randomBytes(bytes).toString('hex')

function catchAll(): Rule {
    return {
        id: 'catch_all',
        tag: hex(16),
        name: '',
        enabled: false,
        priority: 2_147_483_647,
        matchers: [{ type: 'all' }],
        actions: [{ type: 'drop' }],
    }
}

function zone(input: {
    id: string
    name: string
    status: string
    dns: Omit<DnsRecord, 'id'>[]
    account?: string
}): Zone {
    return {
        id: input.id,
        account: input.account ?? ACCOUNT_ID,
        name: input.name,
        status: input.status,
        type: 'full',
        dns: input.dns.map((record) => ({ ...record, id: hex(16) })),
        routing: { enabled: false, readyAt: 0 },
        rules: [],
        catchAll: catchAll(),
        sending: [],
    }
}

function fixture() {
    return {
        id: ACCOUNT_ID,
        name: 'Lumen Labs',
        recipientMode: 'verified_only',
        subdomain: null as string | null,
        zones: [
            zone({
                id: 'b'.repeat(32),
                name: 'lumen.test',
                status: 'active',
                dns: [
                    { type: 'A', name: 'lumen.test', content: '192.0.2.10' },
                    { type: 'CNAME', name: 'mail.lumen.test', content: 'ghs.googlehosted.com' },
                    {
                        type: 'TXT',
                        name: '_dmarc.lumen.test',
                        content: '"v=DMARC1; p=none; rua=mailto:dmarc@lumen.test"',
                    },
                ],
            }),
            zone({ id: 'd'.repeat(32), name: 'studio.test', status: 'active', dns: [] }),
            zone({ id: 'c'.repeat(32), name: 'pending.test', status: 'pending', dns: [] }),
            zone({
                id: 'f'.repeat(32),
                name: 'works.test',
                status: 'active',
                dns: [],
                account: SECOND_ACCOUNT_ID,
            }),
        ],
        buckets: new Map<string, { name: string; creation_date: string }>(),
        workers: new Map<string, Worker>(),
        destinations: [] as Destination[],
        files: new Map<string, Buffer>(),
        fileUploads: new Map<string, FileUpload>(),
        // a new Cloudflare account has R2 off until its owner turns it on in the dashboard
        r2: true,
    }
}

export type Account = ReturnType<typeof fixture>

export let account: Account = fixture()

export function resetAccount() {
    account = fixture()
}

export const zoneById = (id: string) => account.zones.find((item) => item.id === id) ?? null

// What Cloudflare allows as the name of a Worker, and of an account's workers.dev subdomain
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u

// As an owner renames a Worker in the dashboard. It keeps its settings, files and data, and the
// rules that deliver to it follow it.
export function renameWorker(from: string, to: string) {
    const worker = account.workers.get(from)
    if (!(worker && NAME.test(to)) || account.workers.has(to)) return { renamed: false }
    account.workers.delete(from)
    account.workers.set(to, { ...worker, name: to })
    const rules = account.zones.flatMap((zone) => [...zone.rules, zone.catchAll])
    for (const action of rules.flatMap((rule) => rule.actions)) {
        if (action.type === 'worker' && action.value?.[0] === from) action.value = [to]
    }
    return { renamed: true }
}

export function changeSubdomain(name: string) {
    if (!NAME.test(name)) return { changed: false }
    account.subdomain = name
    return { changed: true }
}

export function turnR2(on: boolean) {
    account.r2 = on
    return { r2: on }
}

export function fill(input: { zones: number; rules: number; destinations: number }) {
    const lumen = account.zones.find((item) => item.name === 'lumen.test')
    for (let index = 0; index < input.zones; index++) {
        const name = `a-filler-${String(index).padStart(3, '0')}.test`
        account.zones.push(zone({ id: hex(16), name, status: 'active', dns: [] }))
    }
    for (let index = 0; index < input.rules && lumen; index++) {
        const id = hex(16)
        lumen.rules.push({
            id,
            tag: id,
            name: '',
            enabled: true,
            priority: index,
            matchers: [{ type: 'literal', field: 'to', value: `filler-${index}@lumen.test` }],
            actions: [{ type: 'forward', value: ['elsewhere@example.test'] }],
        })
    }
    for (let index = 0; index < input.destinations; index++) {
        const created = new Date().toISOString()
        account.destinations.unshift({
            id: hex(16),
            email: `filler-${index}@example.test`,
            verified: created,
            created,
            token: hex(24),
        })
    }
    return { zones: account.zones.length }
}

export function stateSetupChanges() {
    return {
        buckets: [...account.buckets.keys()].sort(),
        workers: [...account.workers.keys()].sort(),
        destinations: account.destinations.map((item) => item.email).sort(),
        zones: account.zones.map((item) => ({
            name: item.name,
            dns: item.dns
                .filter((record) => record.owner !== 'routing')
                .map((record) => `${record.type} ${record.name} ${record.content}`)
                .sort(),
            rules: item.rules.map((rule) => ({
                enabled: rule.enabled,
                matchers: rule.matchers,
                actions: rule.actions,
            })),
            catchAll: { enabled: item.catchAll.enabled, actions: item.catchAll.actions },
            sending: item.sending.map((domain) => domain.name).sort(),
        })),
    }
}
