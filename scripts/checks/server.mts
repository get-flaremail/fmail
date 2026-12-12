// Usage: npm run dev:offline, then node scripts/checks/server.mts
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { WORKER_VERSION } from '@flaremail/worker/contract'
import type { Page } from 'playwright-core'
import { offlineUrl } from '../../setup/src/lib/offline.ts'
import { APP, check, eventually, FAKE, finish, withBrowser } from './kit.mts'

const ACCOUNT = 'a'.repeat(32)
const GOOD_TOKEN = 'good-token-0123456789abcdefghij'
const REFUSED_TOKEN = 'bad-token-0123456789abcdefghij'
const COOKIE = '__Host-fmail-token'
const SCRIPT = `/api/cloudflare/accounts/${ACCOUNT}/workers/scripts`
const RELEASE = '0123456789abcdef'
const MAILBOX = 'fmail-lumen-test-a1b2c3d4e5'
const HEADERS = "/*\n  Content-Security-Policy: default-src 'self'\n"

const PAGE = '<!doctype html><div id="root"></div>'
const OTHER_SITE = FAKE.replace('localhost', '127.0.0.1')

interface Answer {
    status: number
    json: unknown
}

function call(page: Page, method: string, path: string, body?: unknown): Promise<Answer> {
    return page.evaluate(
        async (request) => {
            const response = await fetch(request.path, {
                method: request.method,
                ...(request.body === undefined
                    ? {}
                    : {
                          body: JSON.stringify(request.body),
                          headers: { 'content-type': 'application/json' },
                      }),
            })
            const text = await response.text()
            try {
                return { status: response.status, json: JSON.parse(text) }
            } catch {
                return { status: response.status, json: null }
            }
        },
        { method, path, body }
    )
}

function get(value: unknown, ...path: (string | number)[]): unknown {
    let current = value
    for (const key of path) {
        if (typeof current !== 'object' || current === null) return undefined
        current = Reflect.get(current, key)
    }
    return current
}

function fakeWorkersDevAnswer(status: number, body: string) {
    return new Promise<{ url: string; close: () => void }>((resolve) => {
        const server = createServer((_, response) => {
            response.writeHead(status, { 'content-type': 'text/plain; charset=UTF-8' })
            response.end(body)
        })
        server.listen(0, () => {
            const address = server.address()
            const port = typeof address === 'object' && address ? address.port : 0
            resolve({ url: `http://localhost:${port}`, close: () => server.close() })
        })
    })
}

async function lastUpload() {
    const uploads: unknown = await (await fetch(`${FAKE}/__fake/uploads`)).json()
    return Array.isArray(uploads) ? uploads.at(-1) : undefined
}

function binding(upload: unknown, name: string) {
    const bindings = get(upload, 'metadata', 'bindings')
    return Array.isArray(bindings) ? bindings.find((entry) => get(entry, 'name') === name) : null
}

async function checkSession(page: Page) {
    const fresh = await call(page, 'GET', '/api/session')
    check('a new browser is not connected', get(fresh.json, 'connected') === false, fresh)

    const malformed = await call(page, 'PUT', '/api/session', { token: 'short' })
    check('a text that cannot be a token is refused', malformed.status === 400, malformed)

    const refused = await call(page, 'PUT', '/api/session', { token: REFUSED_TOKEN })
    const afterRefusal = await page.context().cookies()
    check('a token that Cloudflare refuses gets its answer', refused.status === 401, refused)
    check('and leaves no cookie', afterRefusal.length === 0, afterRefusal)

    const accepted = await call(page, 'PUT', '/api/session', { token: ` ${GOOD_TOKEN}\n` })
    check(
        'a token that Cloudflare accepts answers with its accounts',
        accepted.status === 200 && get(accepted.json, 'result', 0, 'id') === ACCOUNT,
        accepted
    )
    const cookie = (await page.context().cookies()).find((entry) => entry.name === COOKIE)
    check(
        'the cookie holds the token, for this host only, hidden from scripts',
        cookie?.value === GOOD_TOKEN &&
            cookie.httpOnly &&
            cookie.secure &&
            cookie.sameSite === 'Strict' &&
            cookie.path === '/' &&
            cookie.domain === 'localhost',
        cookie
    )
    const visible = await page.evaluate(() => document.cookie)
    check('a script on the page cannot read it', !visible.includes(COOKIE), visible)

    const connected = await call(page, 'GET', '/api/session')
    check('the browser is now connected', get(connected.json, 'connected') === true, connected)
}

async function checkBatch(page: Page) {
    const batch = (paths: string[]) => call(page, 'POST', '/api/cloudflare', { paths })
    const reads = await batch(['/accounts', `/accounts/${ACCOUNT}/workers/subdomain`])
    check(
        'a batch of reads answers each one, in order',
        reads.status === 200 &&
            get(reads.json, 'answers', 0, 'status') === 200 &&
            String(get(reads.json, 'answers', 0, 'body')).includes(ACCOUNT) &&
            get(reads.json, 'answers', 1, 'status') === 404,
        reads
    )
    const outside = await batch(['/accounts', '/user'])
    check('a batch with a read outside the table is refused', outside.status === 403, outside)
    const climbing = await batch([`/accounts/${ACCOUNT}/../../user`])
    check(
        'and so is a read that leaves the table with dot segments',
        climbing.status === 403,
        climbing
    )
}

async function checkProxy(page: Page) {
    const accounts = await call(page, 'GET', '/api/cloudflare/accounts')
    check(
        'a call of the route table reaches Cloudflare with the token',
        accounts.status === 200 && get(accounts.json, 'success') === true,
        accounts
    )
    const unknown = await call(page, 'GET', '/api/cloudflare/user')
    check(
        'a call outside the table is refused',
        unknown.status === 403 && get(unknown.json, 'error', 'code') === 'not_allowed',
        unknown
    )
    const code = await call(page, 'PUT', `${SCRIPT}/${MAILBOX}`, {})
    check('the proxy uploads no code', code.status === 403, code)
    const any = await call(page, 'GET', `${SCRIPT}/another-worker/settings`)
    check(
        'it reaches a Worker of any name, as setup finds a mailbox by its bindings',
        any.status !== 403,
        any
    )
    const odd = await call(page, 'GET', `${SCRIPT}/Another.Worker/settings`)
    check('but no path that is not the name of a Worker', odd.status === 403, odd)
    const secret = await call(page, 'PUT', `${SCRIPT}/another-worker/secrets`, {
        name: 'SOME_SECRET',
        text: 'some value',
        type: 'secret_text',
    })
    check(
        'it changes only a mailbox: a secret for another Worker is refused',
        secret.status === 403 && get(secret.json, 'error', 'code') === 'not_allowed',
        secret
    )
    const photos = await call(page, 'GET', `/api/cloudflare/accounts/${ACCOUNT}/r2/buckets/photos`)
    check("and it reaches no bucket but a mailbox's", photos.status === 403, photos)
}

// Cloudflare names a file by the hash of its base64 content and its extension
function fileHash(base64: string, extension: string) {
    return createHash('sha256')
        .update(base64 + extension)
        .digest('hex')
        .slice(0, 32)
}

function sendFiles(page: Page, upload: { token: string | null; hash: string; base64: string }) {
    return page.evaluate(
        async (input) => {
            const form = new FormData()
            form.set(input.hash, input.base64)
            const response = await fetch(`/api/worker/files?account=${input.account}`, {
                method: 'POST',
                body: form,
                headers: input.token === null ? {} : { 'x-upload-token': input.token },
            })
            return { status: response.status, json: await response.json().catch(() => null) }
        },
        { ...upload, account: ACCOUNT }
    )
}

async function checkFiles(page: Page) {
    const base64 = Buffer.from(PAGE).toString('base64')
    const hash = fileHash(base64, 'html')
    const session = await call(page, 'POST', `${SCRIPT}/${MAILBOX}/assets-upload-session`, {
        manifest: { '/index.html': { hash, size: PAGE.length } },
    })
    const token = get(session.json, 'result', 'jwt')
    check(
        "the upload of the mail app's files starts with the files that Cloudflare lacks",
        typeof token === 'string' && get(session.json, 'result', 'buckets', 0, 0) === hash,
        session
    )
    const without = await sendFiles(page, { token: null, hash, base64 })
    check('the files route needs the token of the upload', without.status === 400, without)
    const sent = await sendFiles(page, { token: String(token), hash, base64 })
    const done = get(sent.json, 'result', 'jwt')
    check(
        'the files reach Cloudflare, which answers with the token for the Worker',
        sent.status === 201 && typeof done === 'string',
        sent
    )
    return String(done)
}

async function checkUpload(page: Page) {
    await call(page, 'POST', `/api/cloudflare/accounts/${ACCOUNT}/r2/buckets`, {
        name: MAILBOX,
    })
    const files = await checkFiles(page)
    const install = {
        accountId: ACCOUNT,
        name: MAILBOX,
        bucket: MAILBOX,
        files,
        release: RELEASE,
        headers: HEADERS,
    }
    const first = await call(page, 'PUT', '/api/worker', { ...install, firstInstall: true })
    const firstUpload = await lastUpload()
    const key = get(binding(firstUpload, 'SIGNING_KEY'), 'text')
    check('a first install uploads the Worker', first.status === 200, first)
    check(
        'as a module, with the mailbox, the bucket and the mail binding',
        get(firstUpload, 'moduleType') === 'application/javascript+module' &&
            Number(get(firstUpload, 'moduleBytes')) > 100_000 &&
            get(firstUpload, 'metadata', 'main_module') === 'index.js' &&
            get(binding(firstUpload, 'MAILBOX'), 'class_name') === 'Mailbox' &&
            get(binding(firstUpload, 'BLOBS'), 'bucket_name') === MAILBOX &&
            get(binding(firstUpload, 'EMAIL'), 'type') === 'send_email',
        get(firstUpload, 'metadata')
    )
    check(
        'with a new signing key and the mailbox class',
        typeof key === 'string' &&
            key.length >= 40 &&
            get(firstUpload, 'metadata', 'migrations', 'new_sqlite_classes', 0) === 'Mailbox',
        get(firstUpload, 'metadata', 'migrations')
    )
    check(
        'and with the notification service',
        get(binding(firstUpload, 'PUSH_URL'), 'text') === 'https://notifications.flaremail.app',
        binding(firstUpload, 'PUSH_URL')
    )
    check(
        "and with the mail app's files, which the Worker gets only for /v1, their headers and the release name",
        get(firstUpload, 'metadata', 'assets', 'jwt') === files &&
            get(firstUpload, 'metadata', 'assets', 'config', 'not_found_handling') ===
                'single-page-application' &&
            JSON.stringify(get(firstUpload, 'metadata', 'assets', 'config', 'run_worker_first')) ===
                '["/v1/*"]' &&
            get(firstUpload, 'metadata', 'assets', 'config', '_headers') === HEADERS &&
            get(binding(firstUpload, 'WEB_RELEASE'), 'text') === RELEASE,
        get(firstUpload, 'metadata', 'assets')
    )

    await call(page, 'PUT', '/api/worker', { ...install, firstInstall: true })
    const second = get(binding(await lastUpload(), 'SIGNING_KEY'), 'text')
    check('each install gets its own signing key', second !== key && typeof second === 'string')

    const upgrade = await call(page, 'PUT', '/api/worker', { ...install, firstInstall: false })
    const upgradeUpload = await lastUpload()
    const kept = get(upgradeUpload, 'metadata', 'keep_bindings')
    check(
        'an upgrade keeps the secrets and variables, and brings no key and no migration',
        upgrade.status === 200 &&
            JSON.stringify(kept) === '["secret_text","plain_text"]' &&
            binding(upgradeUpload, 'SIGNING_KEY') === undefined &&
            get(upgradeUpload, 'metadata', 'migrations') === undefined,
        get(upgradeUpload, 'metadata')
    )

    const foreign = await call(page, 'PUT', '/api/worker', {
        ...install,
        name: 'Not a Worker',
        firstInstall: false,
    })
    check(
        'an upload under a name that Cloudflare does not allow is refused',
        foreign.status === 400,
        foreign
    )
    const site = await call(page, 'PUT', '/api/worker', {
        ...install,
        name: 'my-site',
        firstInstall: true,
    })
    check(
        "an upload goes only to a mailbox: a new Worker without a mailbox's name is refused",
        site.status === 403,
        site
    )
    const photos = await call(page, 'PUT', '/api/worker', {
        ...install,
        bucket: 'photos-cloudflare-mail',
        firstInstall: false,
    })
    check(
        "an upload whose bucket has no mailbox's name is refused",
        photos.status === 400 &&
            get(photos.json, 'error', 'message') === 'The upload request is not valid.',
        photos
    )
}

async function checkHealth(page: Page) {
    const health = (url: string) =>
        call(page, 'GET', `/api/worker/health?${new URLSearchParams({ url })}`)

    const subdomain = 'mail-server'
    await call(page, 'PUT', `/api/cloudflare/accounts/${ACCOUNT}/workers/subdomain`, { subdomain })
    const address = offlineUrl({ name: MAILBOX, subdomain })
    let local = await health(address)
    await eventually(async () => {
        local = await health(address)
        return get(local.json, 'kind') === 'ok'
    }, 60_000)
    check(
        'the health of a mail Worker is its version and the release of its files',
        get(local.json, 'kind') === 'ok' &&
            get(local.json, 'version') === WORKER_VERSION &&
            get(local.json, 'web') === RELEASE,
        local
    )
    const elsewhere = await health('https://example.com')
    check('an address that is no mail Worker is refused', elsewhere.status === 400, elsewhere)

    const notServed = await fakeWorkersDevAnswer(404, 'error code: 1042')
    const limit = await fakeWorkersDevAnswer(429, 'error code: 1027')
    const broken = await fakeWorkersDevAnswer(500, 'error code: 1101')
    try {
        const missing = await health(notServed.url)
        check('error 1042 means not served', get(missing.json, 'kind') === 'notServed', missing)
        const used = await health(limit.url)
        check('error 1027 means the daily limit', get(used.json, 'kind') === 'limit', used)
        const failed = await health(broken.url)
        check(
            'another failure is passed on with its status',
            get(failed.json, 'kind') === 'failed' && get(failed.json, 'status') === 500,
            failed
        )
    } finally {
        notServed.close()
        limit.close()
        broken.close()
    }
    const nobody = await health('http://localhost:9')
    check(
        'a Worker that does not answer is a failure without a status',
        get(nobody.json, 'kind') === 'failed' && get(nobody.json, 'status') === 0,
        nobody
    )
}

async function checkOutsiders(page: Page) {
    const context = page.context()

    const typed = await context.newPage()
    const navigation = await typed.goto(`${APP}/api/session`)
    check('an address typed into the browser is refused', navigation?.status() === 403)
    await typed.close()

    // another port of the same host is the same site, so SameSite=Strict does not stop its request
    const neighbor = await context.newPage()
    await neighbor.goto(`${FAKE}/__fake/uploads`)
    const [sameSite] = await Promise.all([
        neighbor.waitForResponse((response) => response.url() === `${APP}/api/session`),
        neighbor.evaluate(
            (url) => fetch(url, { mode: 'no-cors', credentials: 'include' }).then(() => null),
            `${APP}/api/session`
        ),
    ])
    check('a page on another port of the same host is refused', sameSite.status() === 403)
    await neighbor.close()

    const stranger = await context.newPage()
    await stranger.goto(`${OTHER_SITE}/__fake/uploads`)
    const outcome = await stranger.evaluate(
        (url) =>
            fetch(url, { method: 'DELETE', credentials: 'include' }).then(
                (response) => `answered ${response.status}`,
                () => 'blocked'
            ),
        `${APP}/api/session`
    )
    await stranger.close()
    const still = await call(page, 'GET', '/api/session')
    check(
        'a page of another site cannot disconnect the browser',
        outcome === 'blocked' && get(still.json, 'connected') === true,
        { outcome, still }
    )
}

async function checkDisconnect(page: Page) {
    const removed = await call(page, 'DELETE', '/api/session')
    const cookies = await page.context().cookies()
    const after = await call(page, 'GET', '/api/session')
    check(
        'disconnecting clears the cookie',
        removed.status === 204 && cookies.length === 0 && get(after.json, 'connected') === false,
        { removed, cookies }
    )
    const proxied = await call(page, 'GET', '/api/cloudflare/accounts')
    check(
        'and the proxy then asks for a token',
        proxied.status === 401 && get(proxied.json, 'error', 'code') === 'token_missing',
        proxied
    )
}

const reset = () => fetch(`${FAKE}/__fake/reset`, { method: 'POST' })

await reset()
await withBrowser(async (browser) => {
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.goto(APP)
    await checkSession(page)
    await checkProxy(page)
    await checkBatch(page)
    await checkUpload(page)
    await checkHealth(page)
    await checkOutsiders(page)
    await checkDisconnect(page)
})
await reset()
finish()
