// Usage: vite build --config mail/vite.config.ts, then node scripts/release.mts
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { WORKER_BUNDLE_VERSION } from '@flaremail/worker/bundle'
import { fileHash, type Release, type ReleaseFile } from '../setup/src/lib/release.ts'

const SOURCE = path.resolve('mail/dist')
const TARGET = path.resolve('setup/public/release')

// Cloudflare takes these as settings of the upload, not as files
const SETTINGS_FILES = new Set(['_headers', '_redirects', '.assetsignore'])

const TYPES: Record<string, string> = {
    html: 'text/html',
    js: 'text/javascript',
    css: 'text/css',
    svg: 'image/svg+xml',
    json: 'application/json',
    webmanifest: 'application/manifest+json',
    png: 'image/png',
    ico: 'image/x-icon',
    woff2: 'font/woff2',
    txt: 'text/plain',
}

rmSync(TARGET, { recursive: true, force: true })
mkdirSync(TARGET, { recursive: true })

const files: ReleaseFile[] = []
const entries = readdirSync(SOURCE, { recursive: true, withFileTypes: true })
for (const entry of entries.filter((each) => each.isFile() && !SETTINGS_FILES.has(each.name))) {
    const source = path.join(entry.parentPath, entry.name)
    const name = path.relative(SOURCE, source)
    const extension = path.extname(name).slice(1)
    const type = TYPES[extension]
    if (!type) throw new Error(`No type for ${name}`)
    const bytes = readFileSync(source)
    // biome-ignore lint/performance/noAwaitInLoops: a few dozen files, read one at a time
    const hash = await fileHash(bytes, name)
    writeFileSync(path.join(TARGET, hash), bytes)
    files.push({ path: `/${name.split(path.sep).join('/')}`, hash, size: bytes.length, type })
}

files.sort((a, b) => a.path.localeCompare(b.path))
const headersFile = path.join(SOURCE, '_headers')
if (!existsSync(headersFile)) throw new Error('The mail app has no _headers file')
const headers = readFileSync(headersFile, 'utf8')
const id = createHash('sha256')
    .update(files.map((file) => `${file.path} ${file.hash}`).join('\n'))
    .update(`\n${headers}`)
    .digest('hex')
    .slice(0, 16)
const release: Release = { id, worker: WORKER_BUNDLE_VERSION, files, headers }
writeFileSync(path.join(TARGET, 'release.json'), `${JSON.stringify(release, null, 4)}\n`)
const kib = Math.round(files.reduce((total, file) => total + file.size, 0) / 1024)
console.log(`Release ${id} for Worker ${WORKER_BUNDLE_VERSION}: ${files.length} files, ${kib} KiB`)
