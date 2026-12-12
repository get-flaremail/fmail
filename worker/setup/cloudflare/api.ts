import * as z from 'zod/mini'
import {
    type CloudflareTransport,
    CODES,
    cloudflare,
    cloudflareGraphql,
    cloudflareList,
    isCloudflareError,
} from './request.ts'

const CLOUDFLARE_ID = /^[0-9a-f]{32}$/u

export const accountIdSchema = z.string().check(z.regex(CLOUDFLARE_ID)).brand<'AccountId'>()
export const zoneIdSchema = z.string().check(z.regex(CLOUDFLARE_ID)).brand<'ZoneId'>()

export type AccountId = z.infer<typeof accountIdSchema>
export type ZoneId = z.infer<typeof zoneIdSchema>

async function orNull<T>(request: Promise<T>, code: number) {
    try {
        return await request
    } catch (error) {
        if (isCloudflareError(error, code)) return null
        throw error
    }
}

const accountSchema = z.object({ id: accountIdSchema, name: z.string() })

export type Account = z.infer<typeof accountSchema>

export const listAccounts = (cf: CloudflareTransport) =>
    cloudflareList(cf, 'listAccounts', accountSchema, { params: {}, perPage: 50 })

const zoneSchema = z.object({
    id: zoneIdSchema,
    name: z.string(),
    status: z.string(),
    type: z.string(),
})

export type Zone = z.infer<typeof zoneSchema>

export const listZones = (cf: CloudflareTransport, accountId: AccountId) =>
    cloudflareList(cf, 'listZones', zoneSchema, {
        params: {},
        query: { 'account.id': accountId },
        perPage: 50,
    })

const bucketSchema = z.object({ name: z.string() })

export const getBucket = (cf: CloudflareTransport, accountId: AccountId, name: string) =>
    orNull(
        cloudflare(cf, 'getBucket', bucketSchema, { params: { account: accountId, bucket: name } }),
        CODES.bucketMissing
    )

export const createBucket = (cf: CloudflareTransport, accountId: AccountId, name: string) =>
    cloudflare(cf, 'createBucket', bucketSchema, { params: { account: accountId }, body: { name } })

// Cloudflare deletes only an empty bucket
export const deleteBucket = (cf: CloudflareTransport, accountId: AccountId, name: string) =>
    orNull(
        cloudflare(cf, 'deleteBucket', z.unknown(), {
            params: { account: accountId, bucket: name },
        }),
        CODES.bucketMissing
    )

export const listBucketKeys = async (cf: CloudflareTransport, accountId: AccountId, name: string) =>
    (
        await cloudflare(cf, 'listBucketObjects', z.array(z.object({ key: z.string() })), {
            params: { account: accountId, bucket: name },
            query: { per_page: 1000 },
        })
    ).map((object) => object.key)

export const deleteBucketObject = (
    cf: CloudflareTransport,
    accountId: AccountId,
    name: string,
    key: string
) =>
    cloudflare(cf, 'deleteBucketObject', z.unknown(), {
        params: { account: accountId, bucket: name, key },
    })

// The list has no bindings. id: the Worker's name.
const workerSchema = z.object({ id: z.string(), modified_on: z.string() })

export const listWorkers = (cf: CloudflareTransport, accountId: AccountId) =>
    cloudflare(cf, 'listWorkers', z.array(workerSchema), { params: { account: accountId } })

const bindingSchema = z.object({
    type: z.string(),
    name: z.string(),
    class_name: z.optional(z.nullable(z.string())),
    bucket_name: z.optional(z.nullable(z.string())),
})

export const workerSettingsSchema = z.object({ bindings: z.array(bindingSchema) })

export type WorkerBinding = z.infer<typeof bindingSchema>

export const getWorkerSettings = (cf: CloudflareTransport, accountId: AccountId, name: string) =>
    orNull(
        cloudflare(cf, 'getWorkerSettings', workerSettingsSchema, {
            params: { account: accountId, worker: name },
        }),
        CODES.workerMissing
    )

export const listWorkerSecrets = (cf: CloudflareTransport, accountId: AccountId, name: string) =>
    cloudflare(cf, 'listWorkerSecrets', z.array(z.object({ name: z.string() })), {
        params: { account: accountId, worker: name },
    })

export const putWorkerSecret = (
    cf: CloudflareTransport,
    accountId: AccountId,
    workerName: string,
    secret: { name: string; text: string }
) =>
    cloudflare(cf, 'putWorkerSecret', z.unknown(), {
        params: { account: accountId, worker: workerName },
        body: { ...secret, type: 'secret_text' },
    })

const accountSubdomainSchema = z.object({ subdomain: z.nullable(z.string()) })

export async function getWorkersSubdomain(cf: CloudflareTransport, accountId: AccountId) {
    try {
        const { subdomain } = await cloudflare(cf, 'getWorkersSubdomain', accountSubdomainSchema, {
            params: { account: accountId },
        })
        return subdomain || null
    } catch (error) {
        if (isCloudflareError(error) && error.status === 404) return null
        throw error
    }
}

export const createWorkersSubdomain = (
    cf: CloudflareTransport,
    accountId: AccountId,
    subdomain: string
) =>
    cloudflare(cf, 'createWorkersSubdomain', accountSubdomainSchema, {
        params: { account: accountId },
        body: { subdomain },
    })

const scriptSubdomainSchema = z.object({ enabled: z.boolean() })

export const getWorkerUrlEnabled = async (
    cf: CloudflareTransport,
    accountId: AccountId,
    name: string
) =>
    (
        await cloudflare(cf, 'getWorkerUrl', scriptSubdomainSchema, {
            params: { account: accountId, worker: name },
        })
    ).enabled

export const enableWorkerUrl = (cf: CloudflareTransport, accountId: AccountId, name: string) =>
    cloudflare(cf, 'enableWorkerUrl', scriptSubdomainSchema, {
        params: { account: accountId, worker: name },
        body: { enabled: true, previews_enabled: false },
    })

export const deleteWorker = (cf: CloudflareTransport, accountId: AccountId, name: string) =>
    orNull(
        cloudflare(cf, 'deleteWorker', z.unknown(), {
            params: { account: accountId, worker: name },
            query: { force: 'true' },
        }),
        CODES.workerMissing
    )

// The web app's files: path → hash and size. Cloudflare answers with the files that it lacks, in
// groups to upload, and a token for their upload. With nothing to upload, that token ends it.
const fileUploadSchema = z.object({
    jwt: z.string(),
    buckets: z.optional(z.nullable(z.array(z.array(z.string())))),
})

export async function startFileUpload(
    cf: CloudflareTransport,
    accountId: AccountId,
    name: string,
    manifest: Record<string, { hash: string; size: number }>
) {
    const started = await cloudflare(cf, 'startFileUpload', fileUploadSchema, {
        params: { account: accountId, worker: name },
        body: { manifest },
    })
    return {
        token: started.jwt,
        buckets: (started.buckets ?? []).filter((each) => each.length > 0),
    }
}

const routingSchema = z.object({ enabled: z.boolean(), status: z.optional(z.nullable(z.string())) })

export type Routing = z.infer<typeof routingSchema>

export const getEmailRouting = (cf: CloudflareTransport, zoneId: ZoneId) =>
    cloudflare(cf, 'getEmailRouting', routingSchema, { params: { zone: zoneId } })

export const enableEmailRouting = (cf: CloudflareTransport, zoneId: ZoneId, name: string) =>
    cloudflare(cf, 'enableEmailRouting', z.unknown(), { params: { zone: zoneId }, body: { name } })

const matcherSchema = z.object({
    type: z.string(),
    field: z.optional(z.string()),
    value: z.optional(z.string()),
})

const actionSchema = z.object({ type: z.string(), value: z.optional(z.array(z.string())) })

const ruleSchema = z.object({
    id: z.optional(z.string()),
    name: z.optional(z.string()),
    enabled: z.boolean(),
    matchers: z.array(matcherSchema),
    actions: z.array(actionSchema),
})

export type RoutingRule = z.infer<typeof ruleSchema>
export type RoutingAction = z.infer<typeof actionSchema>

export interface NewRoutingRule {
    name: string
    enabled: boolean
    matchers: { type: 'literal'; field: 'to'; value: string }[] | { type: 'all' }[]
    actions: { type: 'worker' | 'forward' | 'drop'; value?: string[] }[]
}

const CATCH_ALL = 'catch_all'

export const listRoutingRules = (cf: CloudflareTransport, zoneId: ZoneId) =>
    cloudflareList(cf, 'listRoutingRules', ruleSchema, { params: { zone: zoneId }, perPage: 50 })

export const createRoutingRule = (cf: CloudflareTransport, zoneId: ZoneId, rule: NewRoutingRule) =>
    cloudflare(cf, 'createRoutingRule', ruleSchema, { params: { zone: zoneId }, body: rule })

export const updateRoutingRule = (
    cf: CloudflareTransport,
    zoneId: ZoneId,
    id: string,
    rule: NewRoutingRule
) => cloudflare(cf, 'updateRoutingRule', ruleSchema, { params: { zone: zoneId, id }, body: rule })

export const deleteRoutingRule = (cf: CloudflareTransport, zoneId: ZoneId, id: string) =>
    cloudflare(cf, 'deleteRoutingRule', z.unknown(), { params: { zone: zoneId, id } })

export const getCatchAll = (cf: CloudflareTransport, zoneId: ZoneId) =>
    cloudflare(cf, 'getRoutingRule', ruleSchema, { params: { zone: zoneId, id: CATCH_ALL } })

export const updateCatchAll = (cf: CloudflareTransport, zoneId: ZoneId, rule: NewRoutingRule) =>
    cloudflare(cf, 'updateRoutingRule', ruleSchema, {
        params: { zone: zoneId, id: CATCH_ALL },
        body: rule,
    })

const destinationSchema = z.object({
    id: z.string(),
    email: z.string(),
    verified: z.optional(z.nullable(z.string())),
})

export type Destination = z.infer<typeof destinationSchema>

export const listDestinations = (cf: CloudflareTransport, accountId: AccountId) =>
    cloudflareList(cf, 'listDestinations', destinationSchema, {
        params: { account: accountId },
        perPage: 50,
    })

export const createDestination = (cf: CloudflareTransport, accountId: AccountId, email: string) =>
    cloudflare(cf, 'createDestination', destinationSchema, {
        params: { account: accountId },
        body: { email },
    })

export const deleteDestination = (cf: CloudflareTransport, accountId: AccountId, id: string) =>
    cloudflare(cf, 'deleteDestination', z.unknown(), { params: { account: accountId, id } })

const requiredRecordSchema = z.object({
    type: z.string(),
    name: z.string(),
    content: z.string(),
    priority: z.optional(z.nullable(z.number())),
})

export type RequiredRecord = z.infer<typeof requiredRecordSchema>

export const getRoutingDns = (cf: CloudflareTransport, zoneId: ZoneId) =>
    cloudflare(cf, 'getRoutingDns', z.array(requiredRecordSchema), { params: { zone: zoneId } })

const sendingDomainSchema = z.object({ id: z.string(), name: z.string(), enabled: z.boolean() })

export const listSendingDomains = (cf: CloudflareTransport, zoneId: ZoneId) =>
    cloudflare(cf, 'listSendingDomains', z.array(sendingDomainSchema), { params: { zone: zoneId } })

export const getSendingDns = (cf: CloudflareTransport, zoneId: ZoneId, id: string) =>
    cloudflare(cf, 'getSendingDns', z.array(requiredRecordSchema), {
        params: { zone: zoneId, id },
    })

export const removeSendingDomain = (cf: CloudflareTransport, zoneId: ZoneId, id: string) =>
    cloudflare(cf, 'removeSendingDomain', z.unknown(), { params: { zone: zoneId, id } })

export const onboardSendingDomain = (cf: CloudflareTransport, zoneId: ZoneId, name: string) =>
    cloudflare(cf, 'onboardSendingDomain', sendingDomainSchema, {
        params: { zone: zoneId },
        body: { name },
    })

const sendingLimitsSchema = z.object({
    quota: z.optional(z.nullable(z.object({ value: z.number(), unit: z.string() }))),
    usage: z.optional(z.nullable(z.object({ sent: z.number() }))),
    recipient_mode: z.optional(z.nullable(z.string())),
})

export type SendingLimits = z.infer<typeof sendingLimitsSchema>

export const getSendingLimits = (cf: CloudflareTransport, accountId: AccountId) =>
    cloudflare(cf, 'getSendingLimits', sendingLimitsSchema, { params: { account: accountId } })

const subscriptionsSchema = z.array(
    z.object({
        rate_plan: z.optional(z.nullable(z.object({ id: z.optional(z.nullable(z.string())) }))),
        state: z.optional(z.nullable(z.string())),
    })
)

export type WorkersPlan = 'free' | 'paid'

const ACTIVE_STATES = new Set(['Trial', 'Provisioned', 'Paid', 'AwaitingPayment'])

// Workers Paid is an account subscription. A free account has none, or WORKERS_FREE.
export async function getWorkersPlan(
    cf: CloudflareTransport,
    accountId: AccountId
): Promise<WorkersPlan> {
    const subscriptions = await cloudflare(cf, 'listSubscriptions', subscriptionsSchema, {
        params: { account: accountId },
    })
    const paid = subscriptions.some(
        (subscription) =>
            subscription.rate_plan?.id?.toLowerCase() === 'workers_paid' &&
            ACTIVE_STATES.has(subscription.state ?? '')
    )
    return paid ? 'paid' : 'free'
}

const dnsRecordSchema = z.object({
    id: z.string(),
    type: z.string(),
    name: z.string(),
    content: z.string(),
    priority: z.optional(z.nullable(z.number())),
})

export type DnsRecord = z.infer<typeof dnsRecordSchema>

export const listDnsRecords = (
    cf: CloudflareTransport,
    zoneId: ZoneId,
    filter: { type?: string; name: string }
) =>
    cloudflareList(cf, 'listDnsRecords', dnsRecordSchema, {
        params: { zone: zoneId },
        query: { ...(filter.type ? { type: filter.type } : {}), name: filter.name },
        perPage: 100,
    })

export const listDnsRecordsOfType = (cf: CloudflareTransport, zoneId: ZoneId, type: 'MX' | 'TXT') =>
    cloudflareList(cf, 'listDnsRecords', dnsRecordSchema, {
        params: { zone: zoneId },
        query: { type },
        perPage: 500,
    })

export const createDnsRecord = (cf: CloudflareTransport, zoneId: ZoneId, record: RequiredRecord) =>
    cloudflare(cf, 'createDnsRecord', dnsRecordSchema, {
        params: { zone: zoneId },
        body: { ...record, priority: record.priority ?? undefined, ttl: 1 },
    })

export const deleteDnsRecord = (cf: CloudflareTransport, zoneId: ZoneId, id: string) =>
    cloudflare(cf, 'deleteDnsRecord', z.unknown(), { params: { zone: zoneId, id } })

const usageSchema = z.object({
    viewer: z.object({
        accounts: z.array(
            z.object({
                buckets: z.array(
                    z.object({
                        max: z.object({ payloadSize: z.number(), metadataSize: z.number() }),
                        dimensions: z.object({ bucketName: z.string() }),
                    })
                ),
                databases: z.array(
                    z.object({
                        max: z.object({ storedBytes: z.number() }),
                        dimensions: z.object({ namespaceId: z.string() }),
                    })
                ),
                workers: z.array(z.object({ sum: z.object({ requests: z.number() }) })),
                objects: z.array(
                    z.object({ sum: z.object({ rowsRead: z.number(), rowsWritten: z.number() }) })
                ),
            })
        ),
    }),
})

// R2 reports each bucket about every 30 minutes, and Durable Objects each namespace on days with use
const USAGE_QUERY = `query Usage($account: String!, $today: Date!, $monthAgo: Date!, $hoursAgo: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      buckets: r2StorageAdaptiveGroups(limit: 5000, filter: { datetime_geq: $hoursAgo }, orderBy: [datetime_DESC]) {
        max { payloadSize metadataSize }
        dimensions { bucketName datetime }
      }
      databases: durableObjectsSqlStorageGroups(limit: 5000, filter: { date_geq: $monthAgo }, orderBy: [date_DESC]) {
        max { storedBytes }
        dimensions { namespaceId date }
      }
      workers: workersInvocationsAdaptive(limit: 1, filter: { date: $today }) { sum { requests } }
      objects: durableObjectsPeriodicGroups(limit: 1, filter: { date: $today }) { sum { rowsRead rowsWritten } }
    }
  }
}`

export interface AccountUsage {
    r2Bytes: number
    dbBytes: number
    workerRequests: number
    rowsRead: number
    rowsWritten: number
}

function latestOf<T>(rows: readonly T[], key: (row: T) => string) {
    const latest = new Map<string, T>()
    for (const row of rows) if (!latest.has(key(row))) latest.set(key(row), row)
    return [...latest.values()]
}

const DAY_MS = 86_400_000
const isoDate = (date: Date) => date.toISOString().slice(0, 10)

export async function getAccountUsage(
    cf: CloudflareTransport,
    accountId: AccountId,
    now: Date
): Promise<AccountUsage> {
    const data = await cloudflareGraphql(cf, usageSchema, USAGE_QUERY, {
        account: accountId,
        today: isoDate(now),
        monthAgo: isoDate(new Date(now.getTime() - 31 * DAY_MS)),
        hoursAgo: new Date(now.getTime() - DAY_MS / 4).toISOString(),
    })
    const [account] = data.viewer.accounts
    const buckets = latestOf(account?.buckets ?? [], (row) => row.dimensions.bucketName)
    const databases = latestOf(account?.databases ?? [], (row) => row.dimensions.namespaceId)
    return {
        r2Bytes: buckets.reduce((sum, row) => sum + row.max.payloadSize + row.max.metadataSize, 0),
        dbBytes: databases.reduce((sum, row) => sum + row.max.storedBytes, 0),
        workerRequests: account?.workers[0]?.sum.requests ?? 0,
        rowsRead: account?.objects[0]?.sum.rowsRead ?? 0,
        rowsWritten: account?.objects[0]?.sum.rowsWritten ?? 0,
    }
}
