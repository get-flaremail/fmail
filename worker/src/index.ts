import type * as z from 'zod/mini'
import {
    APP_ID,
    type ApiErrorCode,
    type apiErrorSchema,
    type healthSchema,
    WORKER_VERSION,
} from '../shared/contract.ts'
import { DEVICE_HEADER, ENROLL_HEADER, SESSION_COOKIE, sessionCookie } from './api.ts'
import type { Copy } from './copies.ts'
import { Mailbox } from './mailbox.ts'
import { dedupeKey, rawFileKey } from './mime.ts'
import {
    bearerToken,
    deviceIdFromToken,
    fileKeyFromUrl,
    remoteUrlFromProxy,
    sameSecret,
    sha256Hex,
} from './signing.ts'

const MAILBOX_NAME = 'mailbox'
const UNKNOWN_ADDRESS = 'No mailbox has this address'
const FILE_HEADERS = {
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
}

const CORS_HEADERS = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '86400',
}

function mailboxOf(env: Env) {
    return env.MAILBOX.getByName(MAILBOX_NAME)
}

// Cloudflare forwards only to addresses that the account verified
async function forwardCopy(message: ForwardableEmailMessage, env: Env, copy: Copy) {
    let forwarded = true
    try {
        await message.forward(copy.to)
    } catch (error) {
        console.error({ event: 'forward_failed', error: String(error) })
        forwarded = false
    }
    if (forwarded === copy.refused) {
        try {
            await mailboxOf(env).noteCopy(copy.to, forwarded)
        } catch (error) {
            console.error({ event: 'copy_note_failed', error: String(error) })
        }
    }
    return forwarded
}

function jsonError(status: number, code: ApiErrorCode, message: string) {
    const body: z.input<typeof apiErrorSchema> = { error: { code, message } }
    return Response.json(body, { status })
}

async function serveFile(env: Env, url: URL) {
    const key = await fileKeyFromUrl(env.SIGNING_KEY, url)
    if (!key) return jsonError(403, 'unauthorized', 'This link is not valid or has expired')
    const object = await env.BLOBS.get(key)
    if (!object) return jsonError(404, 'not_found', 'This file no longer exists')
    const headers = new Headers(FILE_HEADERS)
    object.writeHttpMetadata(headers)
    headers.set('etag', object.httpEtag)
    headers.set('cache-control', 'private, max-age=86400')
    return new Response(object.body, { headers })
}

async function proxyImage(env: Env, url: URL) {
    const remoteUrl = await remoteUrlFromProxy(env.SIGNING_KEY, url)
    if (!remoteUrl) return jsonError(403, 'unauthorized', 'This link is not valid')
    const response = await fetch(remoteUrl, {
        headers: {
            'user-agent': 'Mozilla/5.0 (compatible; MailImageProxy/1.0)',
            accept: 'image/*',
        },
        cf: { cacheEverything: true, cacheTtl: 86_400 },
    }).catch(() => null)
    const type = response?.headers.get('content-type') ?? ''
    if (!(response?.ok && type.startsWith('image/'))) return new Response(null, { status: 404 })
    return new Response(response.body, {
        headers: {
            ...FILE_HEADERS,
            'content-type': type,
            'cache-control': 'private, max-age=86400',
        },
    })
}

const OPEN_ROUTES = new Set([
    'POST /v1/session',
    'POST /v1/login',
    'POST /v1/login/params',
    'POST /v1/pairings',
    'POST /v1/pairings/claim',
])

function cookieToken(request: Request) {
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
        const [name, ...value] = part.trim().split('=')
        if (name === SESSION_COOKIE) return value.join('=') || null
    }
    return null
}

function signedOut(response: Response) {
    const headers = new Headers(response.headers)
    headers.append('set-cookie', sessionCookie('', 0))
    return new Response(response.body, { status: response.status, headers })
}

async function forwardToMailbox(request: Request, env: Env, url: URL) {
    const headers = new Headers(request.headers)
    headers.delete(DEVICE_HEADER)
    headers.delete(ENROLL_HEADER)
    const route = `${request.method} ${url.pathname}`
    const bearer = bearerToken(request.headers.get('authorization'))
    if (route === 'POST /v1/devices') {
        const expected = env.ENROLL_SECRET
        const valid = bearer !== null && Boolean(expected) && (await sameSecret(bearer, expected))
        if (!valid)
            return jsonError(401, 'enrollment_invalid', 'The enrollment secret is not valid')
        headers.set(ENROLL_HEADER, await sha256Hex(bearer))
        return mailboxOf(env).fetch(new Request(request, { headers }))
    }
    const cookie = bearer === null ? cookieToken(request) : null
    const ownPage = request.headers.get('sec-fetch-site') === 'same-origin'
    if (OPEN_ROUTES.has(route)) {
        const previous =
            cookie !== null && ownPage ? await deviceIdFromToken(env.SIGNING_KEY, cookie) : null
        if (previous) headers.set(DEVICE_HEADER, previous)
        return mailboxOf(env).fetch(new Request(request, { headers }))
    }
    if (cookie !== null && !ownPage) {
        return jsonError(403, 'forbidden', 'This request did not come from the mail app')
    }
    const deviceId = await deviceIdFromToken(env.SIGNING_KEY, bearer ?? cookie)
    if (!deviceId) {
        const refused = jsonError(401, 'unauthorized', 'This device is not signed in')
        return cookie === null ? refused : signedOut(refused)
    }
    headers.set(DEVICE_HEADER, deviceId)
    const response = await mailboxOf(env).fetch(new Request(request, { headers }))
    return cookie !== null && response.status === 401 ? signedOut(response) : response
}

const NO_WEB_APP = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>FMail</title>
<style>
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f5f7; color: #1d2025; font: 16px/1.5 system-ui, sans-serif }
main { max-width: 30rem; padding: 2rem }
h1 { font-size: 1.4rem }
a { color: #b4520a }
footer { margin-top: 2rem; padding-top: 1rem; border-top: 1px solid #d8dbe0; color: #5f6368; font-size: .85rem }
@media (prefers-color-scheme: dark) { body { background: #0a0a0a; color: #ededed } a { color: #f6821f } footer { border-color: #333; color: #a0a0a0 } }
</style>
<main>
<h1>This mailbox has no web app yet</h1>
<p>It works with the FlareMail phone app. To read it in a browser too, open the <a href="https://setup.flaremail.app/">FlareMail setup app</a> with the Cloudflare account of this mailbox.</p>
<footer>This mailbox runs on its owner's Cloudflare account, with FlareMail. <a href="https://flaremail.app/">Get your own</a></footer>
</main>
</html>
`

function noWebApp(request: Request) {
    if (request.method !== 'GET' || !request.headers.get('accept')?.includes('text/html')) {
        return jsonError(404, 'not_found', 'No such endpoint')
    }
    return new Response(NO_WEB_APP, {
        status: 404,
        headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy':
                "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
            'cache-control': 'no-store',
        },
    })
}

function answer(request: Request, env: Env) {
    const url = new URL(request.url)
    if (url.pathname === '/v1/health') {
        const health: z.input<typeof healthSchema> = {
            app: APP_ID,
            version: WORKER_VERSION,
            web: env.WEB_RELEASE ?? null,
        }
        return Response.json(health)
    }
    if (url.pathname.startsWith('/v1/files/')) return serveFile(env, url)
    if (url.pathname === '/v1/proxy') return proxyImage(env, url)
    if (url.pathname.startsWith('/v1/')) return forwardToMailbox(request, env, url)
    return noWebApp(request)
}

export default {
    async email(message, env) {
        const header = (name: string) => message.headers.get(name)
        const fields = {
            messageId: header('message-id'),
            inReplyTo: header('in-reply-to'),
            references: header('references'),
            subject: header('subject'),
            from: header('from'),
            to: header('to'),
            cc: header('cc'),
            replyTo: header('reply-to'),
            listUnsubscribe: header('list-unsubscribe'),
        }
        const key = dedupeKey({ ...fields, date: header('date'), envelopeTo: message.to })
        const raw = new Uint8Array(await new Response(message.raw).arrayBuffer())
        const rawKey = await rawFileKey(key, raw)
        await env.BLOBS.put(rawKey, raw, { httpMetadata: { contentType: 'message/rfc822' } })
        const delivery = await mailboxOf(env).receive({
            ...fields,
            dedupeKey: key,
            rawKey,
            size: message.rawSize,
            envelopeFrom: message.from,
            envelopeTo: message.to,
        })
        switch (delivery.kind) {
            case 'kept':
                if (delivery.copy) await forwardCopy(message, env, delivery.copy)
                return
            case 'forwarded':
                await env.BLOBS.delete(rawKey)
                if (!(await forwardCopy(message, env, delivery.copy))) {
                    message.setReject(UNKNOWN_ADDRESS)
                }
                return
            case 'refused':
                await env.BLOBS.delete(rawKey)
                message.setReject(UNKNOWN_ADDRESS)
                return
            default: {
                const exhaustive: never = delivery
                return exhaustive
            }
        }
    },

    async fetch(request, env) {
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: CORS_HEADERS })
        }
        let response: Response
        try {
            response = await answer(request, env)
        } catch (error) {
            // Cloudflare's own error page has no CORS headers, so a browser could not read it
            console.error({ event: 'worker_error', error: String(error) })
            response = jsonError(500, 'internal', 'The mail Worker failed to handle this request')
        }
        const headers = new Headers(response.headers)
        headers.set('access-control-allow-origin', '*')
        headers.set('access-control-expose-headers', 'retry-after')
        return new Response(response.body, { status: response.status, headers })
    },
} satisfies ExportedHandler<Env>

export { Mailbox }
