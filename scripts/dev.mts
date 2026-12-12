// Usage: node scripts/dev.mts [conversations to seed, default 400] [--built]
// With --built, the Worker serves the built mail app with its _headers, as a mailbox does.
// With PUSH_URL, the Worker sends notifications to that service, such as the relay that
// cloudflare-notifications-vercel runs for a simulator.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
    WORKER_BUNDLE_VERSION,
    WORKER_COMPATIBILITY_DATE,
    WORKER_MODULE,
} from '@flaremail/worker/bundle'
import { meSchema } from '@flaremail/worker/contract'
import { newPassword } from '@flaremail/worker/password'
import { seedMailbox } from '@flaremail/worker/seed'
import * as z from 'zod/mini'
import { DEV_OWNER } from './dev-owner.mts'

const BUILT = process.argv.includes('--built')
const COUNT = Number(process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? 400)
const ROOT = path.resolve('.workspace/mailbox')
const WORKER_FOLDER = path.join(ROOT, 'worker')
const STATE = path.join(ROOT, 'state')
const MAILBOX = 'http://localhost:8787'
const APP = BUILT ? MAILBOX : 'http://localhost:5173'
const BUILD = path.resolve('mail/dist')

if (BUILT) {
    const build = spawnSync('npx', ['vite', 'build', '--config', 'mail/vite.config.ts'], {
        stdio: 'inherit',
    })
    if (build.status !== 0) process.exit(build.status ?? 1)
}

const secretsSchema = z.object({ SIGNING_KEY: z.string(), ENROLL_SECRET: z.string() })
const ownerSchema = z.object({ token: z.string() })
const codeSchema = z.object({ code: z.string() })

function readJson<T>(file: string, schema: z.ZodMiniType<T>) {
    try {
        const parsed = schema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
        return parsed.success ? parsed.data : null
    } catch {
        return null
    }
}

const release = `${WORKER_BUNDLE_VERSION}:${createHash('sha256').update(WORKER_MODULE).digest('hex')}`
const releaseFile = path.join(ROOT, 'release.txt')
const sameRelease = existsSync(releaseFile) && readFileSync(releaseFile, 'utf8') === release
if (!sameRelease) rmSync(ROOT, { recursive: true, force: true })
mkdirSync(WORKER_FOLDER, { recursive: true })
writeFileSync(releaseFile, release)

const secretsFile = path.join(ROOT, 'secrets.json')
const secrets = readJson(secretsFile, secretsSchema) ?? {
    SIGNING_KEY: randomBytes(32).toString('base64url'),
    ENROLL_SECRET: randomBytes(32).toString('base64url'),
}
writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 })

// The module sits in a folder of its own: wrangler reloads it when anything next to it changes
writeFileSync(path.join(WORKER_FOLDER, 'index.js'), WORKER_MODULE)
writeFileSync(
    path.join(WORKER_FOLDER, 'wrangler.json'),
    JSON.stringify({
        name: 'fmail-dev-mailbox',
        main: 'index.js',
        no_bundle: true,
        find_additional_modules: false,
        compatibility_date: WORKER_COMPATIBILITY_DATE,
        durable_objects: { bindings: [{ name: 'MAILBOX', class_name: 'Mailbox' }] },
        migrations: [{ tag: 'v1', new_sqlite_classes: ['Mailbox'] }],
        r2_buckets: [{ binding: 'BLOBS', bucket_name: 'fmail-dev' }],
        send_email: [{ name: 'EMAIL' }],
        ...(BUILT
            ? {
                  assets: {
                      directory: BUILD,
                      not_found_handling: 'single-page-application',
                      run_worker_first: ['/v1/*'],
                  },
              }
            : {}),
    })
)

const children: ChildProcess[] = [
    spawn(
        'npx',
        [
            'wrangler',
            'dev',
            '--config',
            path.join(WORKER_FOLDER, 'wrangler.json'),
            '--port',
            '8787',
            '--persist-to',
            STATE,
            '--show-interactive-dev-session=false',
            ...Object.entries(secrets).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
            ...(process.env.PUSH_URL ? ['--var', `PUSH_URL:${process.env.PUSH_URL}`] : []),
        ],
        { stdio: ['ignore', 'ignore', 'inherit'], detached: true }
    ),
    // A new Worker package keeps its version, so Vite would keep its copy of the old contract
    ...(BUILT
        ? []
        : [
              spawn(
                  'npx',
                  ['vite', '--config', 'mail/vite.config.ts', ...(sameRelease ? [] : ['--force'])],
                  { stdio: 'inherit', detached: true }
              ),
          ]),
]

function stop() {
    for (const child of children) {
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null)
            continue
        try {
            process.kill(-child.pid, 'SIGTERM')
        } catch {}
    }
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('exit', stop)
for (const child of children) {
    child.on('exit', (code) => {
        process.exitCode ||= code ?? 0
        stop()
    })
}

async function ready(url: string) {
    for (let attempt = 0; attempt < 240; attempt++) {
        // biome-ignore lint/performance/noAwaitInLoops: each attempt waits for the one before
        const answered = await fetch(url).then(
            (response) => response.ok,
            () => false
        )
        if (answered) return
        await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error(`${url} did not start`)
}

async function call(method: string, url: string, token: string, body?: unknown) {
    const response = await fetch(url, {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    })
    return response.status === 204 ? null : response.json()
}

const post = (url: string, body: unknown, token: string) => call('POST', url, token, body)

await ready(`${MAILBOX}/v1/health`)
const ownerFile = path.join(ROOT, 'owner.json')
let owner = readJson(ownerFile, ownerSchema)
if (owner === null) {
    owner = ownerSchema.parse(
        await post(
            `${MAILBOX}/v1/devices`,
            { name: 'Dev stack', platform: 'web' },
            secrets.ENROLL_SECRET
        )
    )
    console.log(`Seeding the mailbox with ${COUNT} conversations`)
    await seedMailbox({
        base: MAILBOX,
        token: owner.token,
        count: COUNT,
        onProgress: (done, total) => {
            if (done % 100 === 0 || done === total) console.log(`  ${done} of ${total}`)
        },
    })
    writeFileSync(ownerFile, JSON.stringify(owner), { mode: 0o600 })
}
const ownerMe = meSchema.parse(await call('GET', `${MAILBOX}/v1/me`, owner.token))
if (!ownerMe.hasPassword) {
    await call('PATCH', `${MAILBOX}/v1/me`, owner.token, { username: DEV_OWNER.username })
    await call('PUT', `${MAILBOX}/v1/me/password`, owner.token, {
        password: await newPassword(DEV_OWNER.password),
    })
}
const { code } = codeSchema.parse(await post(`${MAILBOX}/v1/codes`, { kind: 'link' }, owner.token))
await ready(APP)
console.log(
    `\nSign in to the seeded mailbox (the link works once, for ten minutes):\n${APP}/pair#${code}\nOr sign in as "${DEV_OWNER.username}" with the password "${DEV_OWNER.password}".\n`
)
