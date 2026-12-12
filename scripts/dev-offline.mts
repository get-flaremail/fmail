// Usage: node scripts/dev-offline.mts [--built]
// With --built, the setup app runs from its build, with its _headers, as Cloudflare serves it.
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const APP = 'http://localhost:5173'
const BUILT = process.argv.includes('--built')
const SETUP_VITE = ['--config', 'setup/vite.config.ts', '--mode', 'offline']
const SETUP_HEADERS = 'setup/.cloudflare/output/v1/workers/default/assets/_headers'
const FAKE = 'http://localhost:8788/__fake/state'

const build = spawn(
    'sh',
    [
        '-c',
        'npx vite build --config mail/vite.config.ts --logLevel warn && node scripts/release.mts',
    ],
    { stdio: 'inherit' }
)
const built = await new Promise<number | null>((resolve) => build.on('exit', resolve))
if (built !== 0) process.exit(built ?? 1)

if (BUILT) {
    const setup = spawnSync('npx', ['vite', 'build', ...SETUP_VITE, '--logLevel', 'warn'], {
        stdio: 'inherit',
    })
    if (setup.status !== 0) process.exit(setup.status ?? 1)
    const headers = readFileSync(SETUP_HEADERS, 'utf8')
    const local = headers.replace(
        'https://*.workers.dev',
        'https://*.workers.dev http://*.localhost:*'
    )
    if (local === headers) throw new Error(`${SETUP_HEADERS} does not allow workers.dev`)
    writeFileSync(SETUP_HEADERS, local)
}

const children = [
    spawn('node', ['scripts/fake-cloudflare/index.mts'], { stdio: 'inherit', detached: true }),
    // --force: the Worker's package keeps its version when it changes, and Vite would keep its old copy
    spawn(
        'npx',
        BUILT
            ? ['vite', 'preview', ...SETUP_VITE, '--port', '5173']
            : ['vite', ...SETUP_VITE, '--port', '5173', '--force'],
        { stdio: 'inherit', detached: true }
    ),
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

async function answers(url: string) {
    try {
        return (await fetch(url)).ok
    } catch {
        return false
    }
}

async function ready(url: string) {
    for (let attempt = 0; attempt < 120; attempt++) {
        // biome-ignore lint/performance/noAwaitInLoops: each attempt waits for the one before
        if (await answers(url)) return
        await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error(`${url} did not start`)
}

await ready(FAKE)
await ready(APP)
console.log(`\nThe setup app: ${APP}\nAny API token works, except one that starts with "bad".`)
