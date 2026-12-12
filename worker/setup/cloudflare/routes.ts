import { MAILBOX_NAME_PATTERN } from '../mailbox.ts'

export const PARAMS = {
    account: '[0-9a-f]{32}',
    zone: '[0-9a-f]{32}',
    worker: '[\\w-]{1,63}',
    bucket: MAILBOX_NAME_PATTERN,
    id: '[\\w-]+',
    key: '[^/?#]+',
} as const

type ParamName = keyof typeof PARAMS

type ParamsIn<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}`
    ? Name | ParamsIn<Rest>
    : Path extends `${string}:${infer Name}`
      ? Name
      : never

const route = <const Route extends string>(
    template: ParamsIn<Route> extends ParamName ? Route : never
) => template

export const ROUTES = {
    listAccounts: route('GET /accounts'),
    listSubscriptions: route('GET /accounts/:account/subscriptions'),
    listZones: route('GET /zones'),

    listDnsRecords: route('GET /zones/:zone/dns_records'),
    createDnsRecord: route('POST /zones/:zone/dns_records'),
    deleteDnsRecord: route('DELETE /zones/:zone/dns_records/:id'),

    createBucket: route('POST /accounts/:account/r2/buckets'),
    getBucket: route('GET /accounts/:account/r2/buckets/:bucket'),
    deleteBucket: route('DELETE /accounts/:account/r2/buckets/:bucket'),
    listBucketObjects: route('GET /accounts/:account/r2/buckets/:bucket/objects'),
    deleteBucketObject: route('DELETE /accounts/:account/r2/buckets/:bucket/objects/:key'),

    getWorkersSubdomain: route('GET /accounts/:account/workers/subdomain'),
    createWorkersSubdomain: route('PUT /accounts/:account/workers/subdomain'),
    listWorkers: route('GET /accounts/:account/workers/scripts'),
    getWorkerSettings: route('GET /accounts/:account/workers/scripts/:worker/settings'),
    listWorkerSecrets: route('GET /accounts/:account/workers/scripts/:worker/secrets'),
    putWorkerSecret: route('PUT /accounts/:account/workers/scripts/:worker/secrets'),
    getWorkerUrl: route('GET /accounts/:account/workers/scripts/:worker/subdomain'),
    enableWorkerUrl: route('POST /accounts/:account/workers/scripts/:worker/subdomain'),
    deleteWorker: route('DELETE /accounts/:account/workers/scripts/:worker'),
    // the web app's files: the list of them comes first, then the files that Cloudflare lacks
    startFileUpload: route('POST /accounts/:account/workers/scripts/:worker/assets-upload-session'),

    getEmailRouting: route('GET /zones/:zone/email/routing'),
    getRoutingDns: route('GET /zones/:zone/email/routing/dns'),
    enableEmailRouting: route('POST /zones/:zone/email/routing/dns'),
    listRoutingRules: route('GET /zones/:zone/email/routing/rules'),
    createRoutingRule: route('POST /zones/:zone/email/routing/rules'),
    // the catch-all is the rule with the id `catch_all`
    getRoutingRule: route('GET /zones/:zone/email/routing/rules/:id'),
    updateRoutingRule: route('PUT /zones/:zone/email/routing/rules/:id'),
    deleteRoutingRule: route('DELETE /zones/:zone/email/routing/rules/:id'),
    listDestinations: route('GET /accounts/:account/email/routing/addresses'),
    createDestination: route('POST /accounts/:account/email/routing/addresses'),
    deleteDestination: route('DELETE /accounts/:account/email/routing/addresses/:id'),

    listSendingDomains: route('GET /zones/:zone/email/sending/subdomains'),
    onboardSendingDomain: route('POST /zones/:zone/email/sending/subdomains'),
    removeSendingDomain: route('DELETE /zones/:zone/email/sending/subdomains/:id'),
    getSendingDns: route('GET /zones/:zone/email/sending/subdomains/:id/dns'),
    getSendingLimits: route('GET /accounts/:account/email/sending/limits'),

    graphql: route('POST /graphql'),
} as const

export type RouteName = keyof typeof ROUTES

export type RouteParams<Name extends RouteName> = {
    [Param in ParamsIn<(typeof ROUTES)[Name]>]: string
}

const PLACEHOLDER = /:(?<param>\w+)/gu

function partsOf(name: RouteName) {
    const [method = '', template = ''] = ROUTES[name].split(' ')
    return { method, template }
}

export function requestOf<Name extends RouteName>(name: Name, params: RouteParams<Name>) {
    const { method, template } = partsOf(name)
    const values: Record<string, string> = params
    const path = template.replace(PLACEHOLDER, (_, param: string) =>
        encodeURIComponent(values[param] ?? '')
    )
    return { method, path }
}

function isParamName(name: string): name is ParamName {
    return name in PARAMS
}

function isRouteName(name: string): name is RouteName {
    return name in ROUTES
}

const patterns = Object.keys(ROUTES)
    .filter(isRouteName)
    .map((name) => {
        const { method, template } = partsOf(name)
        const source = template.replace(PLACEHOLDER, (_, param: string) =>
            isParamName(param) ? `(?<${param}>${PARAMS[param]})` : '(?!)'
        )
        return { name, method, pattern: new RegExp(`^${source}$`, 'u') }
    })

export function routeOf(method: string, path: string) {
    for (const entry of patterns) {
        const match = entry.method === method ? path.match(entry.pattern) : null
        if (match) return { name: entry.name, params: { ...match.groups } }
    }
    return null
}
