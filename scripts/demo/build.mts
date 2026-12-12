// FMAIL_MAILBOXES names the mailboxes that the page may reach, https: (any https address) unless set.
// Usage: node scripts/demo/build.mts
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import {
    copyFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { WORKER_COMPATIBILITY_DATE, WORKER_MODULE } from '@flaremail/worker/bundle'
import {
    bodySchema,
    contactSchema,
    deviceSchema,
    draftListSchema,
    labelListSchema,
    mailboxSettingsSchema,
    meSchema,
    recipientsSchema,
    settingsSchema,
    statusSchema,
    threadDetailSchema,
    userSchema,
    webhookListSchema,
} from '@flaremail/worker/contract'
import * as z from 'zod/mini'
import { type DemoSnapshot, RAW_PATH, SNAPSHOT_PATH } from '../../mail/src/demo/snapshot.ts'
import { enroll, fillMailbox, mailboxApi } from './fill.mts'

const ROOT = path.resolve('.workspace/demo')
const WORKER = path.join(ROOT, 'worker')
const PUBLIC = path.join(ROOT, 'public')
const PORT = 8790
const BASE = `http://localhost:${PORT}`
const HOUR = 60 * 60 * 1000

for (const folder of [WORKER, PUBLIC, path.join(ROOT, 'state')]) {
    rmSync(folder, { recursive: true, force: true })
}
mkdirSync(WORKER, { recursive: true })
writeFileSync(path.join(WORKER, 'index.js'), WORKER_MODULE)
writeFileSync(
    path.join(WORKER, 'wrangler.json'),
    JSON.stringify({
        name: 'fmail-demo-mailbox',
        main: 'index.js',
        no_bundle: true,
        find_additional_modules: false,
        compatibility_date: WORKER_COMPATIBILITY_DATE,
        durable_objects: { bindings: [{ name: 'MAILBOX', class_name: 'Mailbox' }] },
        migrations: [{ tag: 'v1', new_sqlite_classes: ['Mailbox'] }],
        r2_buckets: [{ binding: 'BLOBS', bucket_name: 'fmail-demo' }],
        send_email: [{ name: 'EMAIL' }],
    })
)

const enrollSecret = randomBytes(32).toString('base64url')
const worker: ChildProcess = spawn(
    'npx',
    [
        'wrangler',
        'dev',
        '--config',
        path.join(WORKER, 'wrangler.json'),
        '--port',
        String(PORT),
        '--persist-to',
        path.join(ROOT, 'state'),
        '--show-interactive-dev-session=false',
        '--var',
        `SIGNING_KEY:${randomBytes(32).toString('base64url')}`,
        '--var',
        `ENROLL_SECRET:${enrollSecret}`,
    ],
    { stdio: ['ignore', 'ignore', 'inherit'], detached: true }
)
function stop() {
    if (worker.pid === undefined || worker.exitCode !== null) return
    try {
        process.kill(-worker.pid, 'SIGTERM')
    } catch {}
}
process.on('exit', stop)
process.on('SIGINT', () => process.exit(130))

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function started() {
    for (let attempt = 0; attempt < 240; attempt++) {
        // biome-ignore lint/performance/noAwaitInLoops: each attempt waits for the one before
        const ok = await fetch(`${BASE}/v1/health`).then(
            (response) => response.ok,
            () => false
        )
        if (ok) return
        await pause(500)
    }
    throw new Error('The local Worker did not start')
}

async function bodyOf(messageId: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
        // biome-ignore lint/performance/noAwaitInLoops: the Worker reads the body in the background
        const body = await read(bodySchema, `/v1/messages/${messageId}/body`)
        if (body.kind !== 'pending') return body
        await pause(100)
    }
    throw new Error(`The body of ${messageId} stayed pending`)
}

await started()
const token = await enroll(BASE, enrollSecret)
const { threadOfConversation, hoursOf } = await fillMailbox({
    base: BASE,
    token,
    password: randomUUID(),
})
const { call, read } = mailboxApi(BASE, token)

mkdirSync(PUBLIC, { recursive: true })
cpSync(path.resolve('mail/public'), PUBLIC, { recursive: true })
const MAILBOXES = process.env.FMAIL_MAILBOXES ?? 'https:'
const HEADERS = path.join(PUBLIC, '_headers')
const policy = readFileSync(HEADERS, 'utf8')
for (const directive of ["img-src 'self' blob: data:", "connect-src 'self'"]) {
    if (!policy.includes(`${directive};`)) throw new Error(`_headers has no ${directive}`)
}
writeFileSync(
    HEADERS,
    policy
        .replace("img-src 'self' blob: data:;", `img-src 'self' blob: data: ${MAILBOXES};`)
        .replace("connect-src 'self';", `connect-src 'self' ${MAILBOXES};`)
)
const preview = path.resolve('scripts/demo/og.png')
if (existsSync(preview)) copyFileSync(preview, path.join(PUBLIC, 'og.png'))
const FILES = path.join(PUBLIC, 'v1', 'files')
const RAW = path.join(PUBLIC, RAW_PATH)
mkdirSync(FILES, { recursive: true })
mkdirSync(RAW, { recursive: true })

const takenAt = Date.now()
const threads: DemoSnapshot['threads'] = []
const bodies: DemoSnapshot['bodies'] = {}
for (const threadId of threadOfConversation.values()) {
    // biome-ignore lint/performance/noAwaitInLoops: one conversation at a time
    const detail = await read(threadDetailSchema, `/v1/threads/${threadId}`)
    for (const message of detail.messages) {
        const hours = hoursOf.get(message.id)
        if (hours === undefined) throw new Error(`No time for message ${message.id}`)
        message.date = Math.round(takenAt - hours * HOUR)
        bodies[message.id] = await bodyOf(message.id)
        for (const attachment of message.attachments) {
            const bytes = Buffer.from(await (await call('GET', attachment.url)).arrayBuffer())
            const name = `${attachment.id}-${attachment.filename}`
            writeFileSync(path.join(FILES, name), bytes)
            attachment.url = `/v1/files/${encodeURIComponent(name)}`
        }
        const raw = await fetch(`${BASE}/v1/messages/${message.id}/raw`, {
            headers: { authorization: `Bearer ${token}` },
        })
        if (raw.ok) {
            writeFileSync(path.join(RAW, `${message.id}.eml`), Buffer.from(await raw.arrayBuffer()))
        }
    }
    detail.thread.latestAt = Math.max(...detail.messages.map((message) => message.date))
    threads.push(detail)
}

const snapshot: DemoSnapshot = {
    takenAt,
    me: await read(meSchema, '/v1/me'),
    status: await read(statusSchema, '/v1/status'),
    threads,
    bodies,
    drafts: (await read(draftListSchema, '/v1/drafts')).drafts,
    labels: (await read(labelListSchema, '/v1/labels')).labels,
    contacts: await read(z.array(contactSchema), '/v1/contacts'),
    settings: await read(settingsSchema, '/v1/settings'),
    mailbox: await read(mailboxSettingsSchema, '/v1/mailbox'),
    devices: await read(z.array(deviceSchema), '/v1/devices'),
    people: await read(z.array(userSchema), '/v1/people'),
    webhooks: (await read(webhookListSchema, '/v1/webhooks')).webhooks,
    refused: (await read(recipientsSchema, '/v1/recipients')).refused,
}
writeFileSync(path.join(PUBLIC, SNAPSHOT_PATH), JSON.stringify(snapshot))
stop()
console.log(`The demo has ${threads.length} conversations.`)

const build = spawnSync(
    'npx',
    ['vite', 'build', '--config', 'mail/vite.config.ts', '--mode', 'hosted'],
    { stdio: 'inherit' }
)
process.exitCode = build.status ?? 1
