import {
    WORKER_BUNDLE_VERSION,
    WORKER_COMPATIBILITY_DATE,
    WORKER_MODULE,
} from '@flaremail/worker/bundle'
import { healthSchema, type WORKER_VERSION } from '@flaremail/worker/contract'
import { workerSettingsSchema } from '@flaremail/worker/setup/cloudflare/api'
import { routeOf } from '@flaremail/worker/setup/cloudflare/routes'
import { MAIN_MODULE, workerUploadMetadata } from '@flaremail/worker/setup/cloudflare/upload'
import { MAILBOX_NAME, mailboxOf } from '@flaremail/worker/setup/mailbox'
import * as z from 'zod/mini'
import {
    type BatchAnswer,
    batchRequestSchema,
    deployRequestSchema,
    type ServerError,
    sessionRequestSchema,
    TOKEN_PATTERN,
    UPLOAD_TOKEN_HEADER,
    UPLOAD_TOKEN_PATTERN,
    type WorkerHealth,
} from '../src/lib/server-contract.ts'

WORKER_BUNDLE_VERSION satisfies typeof WORKER_VERSION

const API = 'https://api.cloudflare.com/client/v4'
const USER_AGENT = 'FMail/1.0 (web)'
const COOKIE = '__Host-fmail-token'
const COOKIE_SECONDS = 400 * 24 * 60 * 60
const NO_STORE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }

const ACCOUNT_ID = /^[0-9a-f]{32}$/u
const WORKERS_DEV_URL = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u
const LOCAL_URL = /^http:\/\/(?:[a-z0-9-]+\.)*localhost:\d+$/u
const HEALTH_BYTES = 2048
const BASE64_PADDING = /[=]+$/u

function failure(status: number, code: ServerError['error']['code'], message: string) {
    const body: ServerError = { error: { code, message } }
    return Response.json(body, { status, headers: NO_STORE })
}

function cookie(value: string, maxAge: number) {
    return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`
}

function tokenOf(request: Request) {
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
        const [name, value = ''] = part.trim().split('=')
        if (name === COOKIE) return TOKEN_PATTERN.test(value) ? value : null
    }
    return null
}

function cloudflare(env: Env, token: string, path: string, init: RequestInit) {
    return fetch(`${env.CLOUDFLARE_API ?? API}${path}`, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${token}`, 'user-agent': USER_AGENT },
    })
}

function passOn(upstream: Response, extra: Record<string, string> = {}) {
    const headers = new Headers({ ...NO_STORE, ...extra })
    for (const name of ['content-type', 'retry-after']) {
        const value = upstream.headers.get(name)
        if (value !== null) headers.set(name, value)
    }
    return new Response(upstream.body, { status: upstream.status, headers })
}

async function jsonOf(body: Pick<Request, 'json'>): Promise<unknown> {
    try {
        return await body.json()
    } catch {
        return undefined
    }
}

async function session(request: Request, env: Env) {
    if (request.method === 'GET') {
        return Response.json({ connected: tokenOf(request) !== null }, { headers: NO_STORE })
    }
    if (request.method === 'DELETE') {
        return new Response(null, {
            status: 204,
            headers: { ...NO_STORE, 'set-cookie': cookie('', 0) },
        })
    }
    if (request.method !== 'PUT') return failure(405, 'invalid_request', 'Method not allowed')
    const input = sessionRequestSchema.safeParse(await jsonOf(request))
    if (!input.success) {
        return failure(400, 'invalid_request', 'This does not look like a Cloudflare API token.')
    }
    const { token } = input.data
    const upstream = await cloudflare(env, token, '/accounts?per_page=50', { method: 'GET' })
    return passOn(upstream, upstream.ok ? { 'set-cookie': cookie(token, COOKIE_SECONDS) } : {})
}

const PATH_BASE = 'https://path.test'

function readOf(path: string) {
    let url: URL
    try {
        url = new URL(path, PATH_BASE)
    } catch {
        return null
    }
    if (url.origin !== PATH_BASE || routeOf('GET', url.pathname) === null) return null
    return `${url.pathname}${url.search}`
}

async function batch(request: Request, env: Env) {
    if (request.method !== 'POST') return failure(405, 'invalid_request', 'Method not allowed')
    const token = tokenOf(request)
    if (!token) return failure(401, 'token_missing', 'No Cloudflare API token is stored.')
    const input = batchRequestSchema.safeParse(await jsonOf(request))
    if (!input.success) return failure(400, 'invalid_request', 'The batch is not valid.')
    const reads = input.data.paths.map(readOf)
    const allowed = reads.filter((read) => read !== null)
    if (allowed.length !== reads.length) {
        return failure(403, 'not_allowed', 'The app does not use this part of the Cloudflare API.')
    }
    const answers = await Promise.all(
        allowed.map(async (path) => {
            const upstream = await cloudflare(env, token, path, { method: 'GET' })
            return { status: upstream.status, body: await upstream.text() }
        })
    )
    const body: BatchAnswer = { answers }
    return Response.json(body, { headers: NO_STORE })
}

const settingsAnswerSchema = z.object({ result: workerSettingsSchema })

async function refusedChange(env: Env, token: string, account: string, worker: string) {
    const path = `/accounts/${account}/workers/scripts/${worker}/settings`
    const answer = await cloudflare(env, token, path, { method: 'GET' })
    if (answer.status === 404 && MAILBOX_NAME.test(worker)) return null
    if (answer.ok) {
        const settings = settingsAnswerSchema.safeParse(await jsonOf(answer))
        if (settings.success && mailboxOf(worker, settings.data.result)) return null
    } else if (answer.status !== 404) {
        return passOn(answer)
    }
    return failure(403, 'not_allowed', 'The app changes only its own mail Workers.')
}

async function proxy(request: Request, env: Env, url: URL) {
    const path = url.pathname.slice('/api/cloudflare'.length)
    const route = routeOf(request.method, path)
    if (route === null) {
        return failure(403, 'not_allowed', 'The app does not use this part of the Cloudflare API.')
    }
    const token = tokenOf(request)
    if (!token) return failure(401, 'token_missing', 'No Cloudflare API token is stored.')
    const { account, worker } = route.params
    if (request.method !== 'GET' && account && worker) {
        const refused = await refusedChange(env, token, account, worker)
        if (refused) return refused
    }
    const type = request.headers.get('content-type')
    const hasBody = request.method !== 'GET' && request.method !== 'DELETE'
    const upstream = await cloudflare(env, token, `${path}${url.search}`, {
        method: request.method,
        ...(hasBody ? { body: await request.arrayBuffer() } : {}),
        ...(type === null ? {} : { headers: { 'content-type': type } }),
    })
    return passOn(upstream)
}

function randomToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    return btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(BASE64_PADDING, '')
}

async function deployWorker(request: Request, env: Env) {
    if (request.method !== 'PUT') return failure(405, 'invalid_request', 'Method not allowed')
    const token = tokenOf(request)
    if (!token) return failure(401, 'token_missing', 'No Cloudflare API token is stored.')
    const input = deployRequestSchema.safeParse(await jsonOf(request))
    if (!input.success) return failure(400, 'invalid_request', 'The upload request is not valid.')
    const { accountId, name, bucket, firstInstall, files, release, headers } = input.data
    const refused = await refusedChange(env, token, accountId, name)
    if (refused) return refused
    const metadata = workerUploadMetadata({
        compatibilityDate: WORKER_COMPATIBILITY_DATE,
        bucket,
        firstInstall: firstInstall ? { signingKey: randomToken() } : null,
        pushUrl: env.PUSH_URL || undefined,
        web: { files, release, headers },
        setupUrl: new URL(request.url).origin,
    })
    const form = new FormData()
    form.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
    form.set(
        MAIN_MODULE,
        new File([WORKER_MODULE], MAIN_MODULE, { type: 'application/javascript+module' })
    )
    const path = `/accounts/${accountId}/workers/scripts/${name}`
    return passOn(await cloudflare(env, token, path, { method: 'PUT', body: form }))
}

async function uploadFiles(request: Request, env: Env, url: URL) {
    if (request.method !== 'POST') return failure(405, 'invalid_request', 'Method not allowed')
    if (!tokenOf(request))
        return failure(401, 'token_missing', 'No Cloudflare API token is stored.')
    const account = url.searchParams.get('account') ?? ''
    const upload = request.headers.get(UPLOAD_TOKEN_HEADER) ?? ''
    const type = request.headers.get('content-type') ?? ''
    if (
        !(
            ACCOUNT_ID.test(account) &&
            UPLOAD_TOKEN_PATTERN.test(upload) &&
            type.startsWith('multipart/form-data')
        )
    ) {
        return failure(400, 'invalid_request', 'The upload request is not valid.')
    }
    const path = `/accounts/${account}/workers/assets/upload?base64=true`
    const upstream = await fetch(`${env.CLOUDFLARE_API ?? API}${path}`, {
        method: 'POST',
        body: await request.arrayBuffer(),
        headers: {
            authorization: `Bearer ${upload}`,
            'content-type': type,
            'user-agent': USER_AGENT,
        },
    })
    return passOn(upstream)
}

async function firstBytes(response: Response, limit: number) {
    const reader = response.body?.getReader()
    if (!reader) return ''
    const chunks: Uint8Array[] = []
    let length = 0
    while (length <= limit) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        length += value.length
    }
    await reader.cancel()
    const bytes = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.length
    }
    return new TextDecoder().decode(bytes.subarray(0, limit))
}

function healthIn(text: string) {
    try {
        const health = healthSchema.safeParse(JSON.parse(text))
        return health.success ? health.data : null
    } catch {
        return null
    }
}

// Cloudflare's own error answers have no CORS headers, so a browser cannot tell them from being
// offline. From here they can be read.
async function workerHealth(env: Env, url: URL) {
    const target = url.searchParams.get('url') ?? ''
    const local = env.CLOUDFLARE_API !== undefined && LOCAL_URL.test(target)
    if (!(WORKERS_DEV_URL.test(target) || local)) {
        return failure(400, 'invalid_request', 'This is not the address of a mail Worker.')
    }
    let health: WorkerHealth
    try {
        const upstream = await fetch(`${target}/v1/health`, {
            headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
            redirect: 'manual',
        })
        const text = await firstBytes(upstream, HEALTH_BYTES)
        const answer = upstream.ok ? healthIn(text) : null
        if (answer !== null) health = { kind: 'ok', version: answer.version, web: answer.web }
        else if (upstream.status === 429 && text.includes('1027')) health = { kind: 'limit' }
        else if (upstream.status === 404 && text.includes('1042')) health = { kind: 'notServed' }
        else health = { kind: 'failed', status: upstream.status }
    } catch {
        health = { kind: 'failed', status: 0 }
    }
    return Response.json(health, { headers: NO_STORE })
}

function answer(request: Request, env: Env, url: URL) {
    if (request.headers.get('sec-fetch-site') !== 'same-origin') {
        return failure(403, 'forbidden', 'This request did not come from the app.')
    }
    if (url.pathname === '/api/session') return session(request, env)
    if (url.pathname === '/api/worker') return deployWorker(request, env)
    if (url.pathname === '/api/worker/files') return uploadFiles(request, env, url)
    if (url.pathname === '/api/worker/health' && request.method === 'GET') {
        return workerHealth(env, url)
    }
    if (url.pathname === '/api/cloudflare') return batch(request, env)
    if (url.pathname.startsWith('/api/cloudflare/')) return proxy(request, env, url)
    return failure(404, 'invalid_request', 'No such endpoint')
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url)
        const response = await answer(request, env, url)
        const route = url.pathname.startsWith('/api/cloudflare/')
            ? routeOf(request.method, url.pathname.slice('/api/cloudflare'.length))?.name
            : url.pathname
        console.log({ route, method: request.method, status: response.status })
        return response
    },
} satisfies ExportedHandler<Env>
