import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { bin } from './bin.mts'

const root = fileURLToPath(new URL('..', import.meta.url))

export async function freePort() {
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    await new Promise((resolve) => server.close(resolve))
    if (address === null || typeof address === 'string') throw new Error('No free port')
    return address.port
}

export interface LocalWorker {
    base: string
    enrollSecret: string
    stop: () => Promise<void>
}

export async function startWorker(
    options: { vars?: Record<string, string>; config?: string; state?: string } = {}
): Promise<LocalWorker> {
    const port = await freePort()
    const state = options.state ?? mkdtempSync(join(tmpdir(), 'mail-worker-'))
    const all = {
        SIGNING_KEY: randomBytes(32).toString('base64url'),
        ENROLL_SECRET: randomBytes(32).toString('base64url'),
        ...options.vars,
    }
    const enrollSecret = all.ENROLL_SECRET
    const args = [
        'dev',
        ...(options.config ? ['--config', options.config] : []),
        '--port',
        String(port),
        '--inspector-port',
        String(await freePort()),
        '--persist-to',
        state,
        '--show-interactive-dev-session=false',
        ...Object.entries(all).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
    ]
    // its own process group, so that stopping it also stops the runtime that it starts
    const child = spawn(bin('wrangler'), args, {
        cwd: root,
        detached: true,
        stdio: ['ignore', 'ignore', 'pipe'],
    })
    let log = ''
    child.stderr.on('data', (chunk: Buffer) => {
        log += chunk.toString()
    })
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    const kill = () => {
        if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
            process.kill(-child.pid, 'SIGTERM')
        }
        if (!options.state) rmSync(state, { recursive: true, force: true })
    }
    const stop = async () => {
        kill()
        const late = setTimeout(() => {
            if (child.pid !== undefined && child.exitCode === null)
                process.kill(-child.pid, 'SIGKILL')
        }, 5000)
        await exited
        clearTimeout(late)
    }
    process.once('exit', kill)
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
        process.once(signal, () => {
            kill()
            process.exit(130)
        })
    }
    const base = `http://localhost:${port}`
    for (let attempt = 0; attempt < 120 && child.exitCode === null; attempt++) {
        const ready = await fetch(`${base}/v1/health`).then(
            (response) => response.ok,
            () => false
        )
        if (ready) return { base, enrollSecret, stop }
        await new Promise((resolve) => setTimeout(resolve, 500))
    }
    await stop()
    throw new Error(`wrangler dev did not start:\n${log}`)
}

export async function startReplayWorker(
    name: string,
    options: { allowed?: readonly string[]; vars?: Record<string, string> } = {}
) {
    const { allowed, vars } = options
    const dir = join(root, '.workspace', name)
    mkdirSync(dir, { recursive: true })
    const config = join(dir, 'wrangler.jsonc')
    writeFileSync(
        config,
        JSON.stringify({
            name: `mail-${name}`,
            main: '../../scripts/replay-worker.ts',
            compatibility_date: '2026-12-01',
            durable_objects: { bindings: [{ name: 'MAILBOX', class_name: 'Mailbox' }] },
            migrations: [{ tag: 'v1', new_sqlite_classes: ['Mailbox'] }],
            r2_buckets: [{ binding: 'BLOBS', bucket_name: `mail-${name}` }],
            send_email: [
                { name: 'EMAIL', ...(allowed ? { allowed_destination_addresses: allowed } : {}) },
            ],
        })
    )
    return startWorker({ config, ...(vars ? { vars } : {}) })
}
