import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { WORKERS_DEV_PORT } from '../../setup/src/lib/offline.ts'

export const CLOUD = path.resolve('.workspace/cloud')

export interface Deployment {
    runtimeFolder: string
    module: string
    compatibilityDate: string
    vars: Record<string, string>
    secrets: Record<string, string>
    bucket: string | null
    files: Map<string, Buffer> | null
    filesConfig: Record<string, unknown>
}

const running = new Map<string, ChildProcess>()
const ports = new Map<string, number>()

function portFor(local: string) {
    const port = ports.get(local) ?? WORKERS_DEV_PORT + 1 + ports.size
    ports.set(local, port)
    return port
}

export const portOf = (local: string) => (running.has(local) ? (ports.get(local) ?? null) : null)

const localUrl = (local: string) => `http://localhost:${portFor(local)}`

const folderOf = (local: string) => path.join(CLOUD, 'workers', local)

const written = new Map<string, string>()

function writeOnce(file: string, content: string | Buffer) {
    const key = createHash('sha256').update(content).digest('hex')
    if (written.get(file) === key) return
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, content)
    written.set(file, key)
}

function forget(folder: string) {
    for (const item of [...written.keys()]) {
        if (item === folder || item.startsWith(folder + path.sep)) written.delete(item)
    }
}

function writeFiles(folder: string, files: Map<string, Buffer> | null) {
    const list = [...(files ?? [])].map(([file, bytes]) => `${file} ${bytes.length}`).join('\n')
    const key = createHash('sha256').update(list).digest('hex')
    if (written.get(folder) === key) return
    rmSync(folder, { recursive: true, force: true })
    forget(folder)
    for (const [file, bytes] of files ?? []) writeOnce(path.join(folder, file), bytes)
    written.set(folder, key)
}

function write(deployment: Deployment) {
    const folder = folderOf(deployment.runtimeFolder)
    // the module sits in a folder of its own: wrangler reloads when anything next to it changes
    const code = path.join(folder, 'worker')
    writeOnce(path.join(code, 'index.js'), deployment.module)
    // Cloudflare takes _headers as a setting. wrangler reads it as a file next to the others.
    const { _headers: headers, ...filesConfig } = deployment.filesConfig
    const files =
        deployment.files && typeof headers === 'string'
            ? new Map([...deployment.files, ['_headers', Buffer.from(headers)]])
            : deployment.files
    writeFiles(path.join(folder, 'assets'), files)
    const config = {
        name: deployment.runtimeFolder,
        main: 'index.js',
        no_bundle: true,
        find_additional_modules: false,
        compatibility_date: deployment.compatibilityDate,
        durable_objects: { bindings: [{ name: 'MAILBOX', class_name: 'Mailbox' }] },
        migrations: [{ tag: 'v1', new_sqlite_classes: ['Mailbox'] }],
        ...(deployment.bucket
            ? { r2_buckets: [{ binding: 'BLOBS', bucket_name: deployment.bucket }] }
            : {}),
        send_email: [{ name: 'EMAIL' }],
        // Cloudflare keeps secrets apart. Here they are settings that wrangler reloads when they change.
        vars: { ...deployment.vars, ...deployment.secrets },
        ...(deployment.files ? { assets: { directory: '../assets', ...filesConfig } } : {}),
    }
    writeOnce(path.join(code, 'wrangler.json'), JSON.stringify(config, null, 4))
    return { config: path.join(code, 'wrangler.json'), state: path.join(folder, 'state') }
}

function exited(child: ChildProcess) {
    return new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) resolve()
        else child.once('exit', () => resolve())
    })
}

export async function stop(local: string) {
    const child = running.get(local)
    if (!child?.pid) return
    running.delete(local)
    try {
        process.kill(-child.pid, 'SIGTERM')
    } catch {}
    await exited(child)
}

// A new version replaces the one that runs, as a deployment does. A Worker that runs already
// reloads by itself, and its address keeps answering meanwhile.
export function deploy(deployment: Deployment) {
    const { config, state } = write(deployment)
    if (running.has(deployment.runtimeFolder)) return
    const child = spawn(
        'npx',
        [
            'wrangler',
            'dev',
            '--config',
            config,
            '--port',
            String(portFor(deployment.runtimeFolder)),
            '--persist-to',
            state,
            '--show-interactive-dev-session=false',
        ],
        {
            stdio: ['ignore', 'ignore', 'inherit'],
            detached: true,
            env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
        }
    )
    running.set(deployment.runtimeFolder, child)
}

// A deleted Worker loses its Durable Objects. Its bucket's files stay, as the bucket does.
export async function remove(local: string) {
    await stop(local)
    const folder = folderOf(local)
    forget(folder)
    rmSync(path.join(folder, 'state', 'v3', 'do'), { recursive: true, force: true })
    rmSync(path.join(folder, 'worker'), { recursive: true, force: true })
    rmSync(path.join(folder, 'assets'), { recursive: true, force: true })
}

export const isRunning = (local: string) => running.has(local)

export function explorer(local: string, bucketPath: string) {
    return `${localUrl(local)}/cdn-cgi/explorer/api/r2/buckets/${bucketPath}`
}

export async function deliver(local: string, envelope: { from: string; to: string }, raw: string) {
    const query = new URLSearchParams(envelope)
    const response = await fetch(`${localUrl(local)}/cdn-cgi/handler/email?${query}`, {
        method: 'POST',
        body: raw,
    })
    return response.ok
}

export async function stopAll() {
    await Promise.all([...running.keys()].map((local) => stop(local)))
}

export async function removeAll() {
    await stopAll()
    ports.clear()
    const folder = path.join(CLOUD, 'workers')
    forget(folder)
    rmSync(folder, { recursive: true, force: true })
}
