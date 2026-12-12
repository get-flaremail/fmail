// Usage: node scripts/fake-cloudflare/index.mts [port, default 8788]
// `npm run dev:offline` sends the setup server's Cloudflare calls here. Any token works, except one
// that starts with "bad", which this "Cloudflare" refuses. One that starts with "one-domain" can use
// lumen.test only, as a token for one zone can.
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, request, type ServerResponse } from 'node:http'
import { PARAMS, routeOf } from '@flaremail/worker/setup/cloudflare/routes'
import { offlineUrl, offlineWorkerOf, WORKERS_DEV_PORT } from '../../setup/src/lib/offline.ts'
import {
    account,
    accountOfToken,
    changeSubdomain,
    fill,
    renameWorker,
    resetAccount,
    stateSetupChanges,
    turnR2,
} from './account.mts'
import { fail, handlers, type Reply, verifyDestination } from './api.mts'
import * as runtime from './runtime.mts'
import { uploadFiles, uploads, uploadWorker } from './uploads.mts'

const PORT = Number(process.argv[2] ?? 8788)
const BASE = '/client/v4'
const BEARER = /^Bearer\s+/iu
const WORKER_UPLOAD = new RegExp(
    `^/accounts/(?<account>${PARAMS.account})/workers/scripts/(?<worker>${PARAMS.worker})$`,
    'u'
)
const FILES_UPLOAD = /^\/accounts\/[0-9a-f]{32}\/workers\/assets\/upload$/u
const PATH_ADDRESS = /^\/@(?<host>[a-z0-9-]+\.[a-z0-9-]+)(?<rest>\/.*)?$/u

const calls = new Map<string, number>()
const refused: { method: string; path: string; session: string }[] = []

const SERVED_LIMIT = 5000
interface WorkerRequest {
    worker: string
    method: string
    path: string
    agent: string
    session: string
    at: number
}
const served: WorkerRequest[] = []
const missed: WorkerRequest[] = []

function sessionOf(authorization: string | undefined) {
    if (!authorization) return ''
    return createHash('sha256').update(authorization).digest('hex').slice(0, 8)
}

function count(name: string) {
    calls.set(name, (calls.get(name) ?? 0) + 1)
}

function graphql() {
    const totals = { sum: { requests: 0 } }
    const rows = { sum: { rowsRead: 0, rowsWritten: 0 } }
    const accounts = [{ buckets: [], databases: [], workers: [totals], objects: [rows] }]
    return { data: { viewer: { accounts } }, errors: null }
}

function answerTo(request: Request, url: URL): Reply | Promise<Reply> | { raw: unknown } {
    const path = url.pathname.slice(BASE.length)
    const token = (request.headers.get('authorization') ?? '').replace(BEARER, '')
    // the files come with the token that their upload's start gave, not with the account's
    if (request.method === 'POST' && FILES_UPLOAD.test(path)) {
        count('uploadFiles')
        return uploadFiles(request, token)
    }
    if (!token || token.startsWith('bad')) return fail(401, 10_000, 'Authentication error')
    const upload = request.method === 'PUT' ? path.match(WORKER_UPLOAD)?.groups : undefined
    if (upload) {
        count('uploadWorker')
        return uploadWorker(request, {
            accountId: upload.account ?? '',
            tokenAccount: accountOfToken(token),
            name: upload.worker ?? '',
        })
    }
    const route = routeOf(request.method, path)
    const zone = route?.params.zone
    const lumen = account.zones.find((item) => item.name === 'lumen.test')
    if (token.startsWith('one-domain') && zone !== undefined && zone !== lumen?.id) {
        return fail(403, 10_000, 'Authentication error')
    }
    if (route?.name === 'graphql') {
        count('graphql')
        return { raw: graphql() }
    }
    const handler = route ? handlers[route.name] : undefined
    if (!(route && handler)) return fail(404, 7003, `Not faked: ${request.method} ${path}`)
    count(route.name)
    return handler({ params: route.params, url, request, account: accountOfToken(token) })
}

async function webRequestOf(incoming: IncomingMessage, url: URL) {
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(chunk)
    const headers = new Headers()
    for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === 'string') headers.set(name, value)
    }
    const method = incoming.method ?? 'GET'
    const hasBody = method !== 'GET' && method !== 'HEAD'
    return new Request(url, {
        method,
        headers,
        ...(hasBody ? { body: Buffer.concat(chunks) } : {}),
    })
}

async function reset() {
    await runtime.removeAll()
    resetAccount()
    uploads.length = 0
    calls.clear()
    served.length = 0
    missed.length = 0
    refused.length = 0
}

function workers() {
    const { subdomain } = account
    return [...account.workers.values()].map((worker) => ({
        name: worker.name,
        account: worker.account,
        bucket:
            worker.bindings.find((binding) => binding.type === 'r2_bucket')?.bucket_name ?? null,
        url: subdomain ? offlineUrl({ name: worker.name, subdomain }) : null,
    }))
}

async function control(url: URL, method: string): Promise<unknown> {
    const param = (name: string) => url.searchParams.get(name) ?? ''
    switch (url.pathname) {
        case '/__fake/state':
            return stateSetupChanges()
        case '/__fake/uploads':
            return uploads
        case '/__fake/calls':
            return Object.fromEntries(calls)
        case '/__fake/served':
            return served
        case '/__fake/missed':
            return missed
        case '/__fake/refused':
            return refused
        case '/__fake/workers':
            return workers()
        case '/__fake/verify':
            return { verified: verifyDestination(param('token')) }
        case '/__fake/reset':
            if (method !== 'POST') return { error: 'POST only' }
            await reset()
            return { reset: true }
        case '/__fake/rename':
            if (method !== 'POST') return { error: 'POST only' }
            return renameWorker(param('from'), param('to'))
        case '/__fake/subdomain':
            if (method !== 'POST') return { error: 'POST only' }
            return changeSubdomain(param('name'))
        case '/__fake/r2':
            if (method !== 'POST') return { error: 'POST only' }
            return turnR2(param('on') !== 'false')
        case '/__fake/fill':
            if (method !== 'POST') return { error: 'POST only' }
            return fill({
                zones: Number(param('zones')),
                rules: Number(param('rules')),
                destinations: Number(param('destinations')),
            })
        default:
            return { error: 'No such control' }
    }
}

// workers.dev: a Worker answers at its name and the account's subdomain, as long as both are
// current. Elsewhere, and while the Worker starts, the answer is Cloudflare's error 1042. iOS lets
// the phone app reach only localhost without TLS, so a Worker also answers at
// localhost:8801/@<name>.<subdomain>.
function workersDev(incoming: IncomingMessage, response: ServerResponse) {
    const notServed = () => {
        response.writeHead(404, { 'content-type': 'text/plain; charset=UTF-8' })
        response.end('error code: 1042')
    }
    const byPath = (incoming.url ?? '/').match(PATH_ADDRESS)?.groups
    const path = byPath ? (byPath.rest ?? '/') : (incoming.url ?? '/')
    const address = offlineWorkerOf(
        byPath?.host ? `${byPath.host}.localhost` : (incoming.headers.host ?? '')
    )
    const worker =
        address && address.subdomain === account.subdomain
            ? account.workers.get(address.name)
            : undefined
    const port = worker ? runtime.portOf(worker.runtimeFolder) : null
    const seen = {
        worker: address?.name ?? '',
        method: incoming.method ?? 'GET',
        path,
        agent: incoming.headers['user-agent'] ?? '',
        session: sessionOf(incoming.headers.authorization),
        at: Date.now(),
    }
    if (port === null || !address) {
        missed.push(seen)
        missed.splice(0, missed.length - SERVED_LIMIT)
        notServed()
        return
    }
    served.push(seen)
    served.splice(0, served.length - SERVED_LIMIT)
    const upstream = request(
        {
            host: 'localhost',
            port,
            method: incoming.method,
            path,
            headers: incoming.headers,
        },
        (answer) => {
            response.writeHead(answer.statusCode ?? 502, answer.headers)
            answer.pipe(response)
        }
    )
    upstream.on('error', () => {
        if (response.headersSent) response.destroy()
        else notServed()
    })
    incoming.pipe(upstream)
}

await reset()

const server = createServer(async (incoming, response) => {
    const url = new URL(incoming.url ?? '/', `http://localhost:${PORT}`)
    if (url.pathname.startsWith('/__fake/')) {
        const answer = await control(url, incoming.method ?? 'GET')
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(answer))
        return
    }
    const reply = await answerTo(await webRequestOf(incoming, url), url)
    if ('raw' in reply) {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(reply.raw))
        return
    }
    const status = reply.status ?? 200
    console.log(status, incoming.method, url.pathname)
    if (status === 403) {
        refused.push({
            method: incoming.method ?? 'GET',
            path: url.pathname.slice(BASE.length),
            session: sessionOf(incoming.headers.authorization),
        })
    }
    if (status === 204) {
        response.writeHead(204)
        response.end()
        return
    }
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(
        JSON.stringify({
            success: status < 400,
            errors: reply.errors === undefined ? [] : reply.errors,
            messages: [],
            result: reply.result ?? null,
            ...(reply.resultInfo ? { result_info: reply.resultInfo } : {}),
        })
    )
})
server.listen(PORT, () => console.log(`Fake Cloudflare API on http://localhost:${PORT}${BASE}`))

const workersDevServer = createServer(workersDev)
workersDevServer.listen(WORKERS_DEV_PORT, () =>
    console.log(`Fake workers.dev on http://<worker>.<subdomain>.localhost:${WORKERS_DEV_PORT}`)
)

async function shutDown() {
    server.close()
    workersDevServer.close()
    await runtime.stopAll()
    process.exit(0)
}
process.on('SIGINT', shutDown)
process.on('SIGTERM', shutDown)
