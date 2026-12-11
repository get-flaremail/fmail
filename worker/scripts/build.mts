import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as z from 'zod/mini'
import { bin } from './bin.mts'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')
const contractFile = join(root, 'shared', 'contract.ts')
const recordFile = join(root, 'version.json')
const packageFile = join(root, 'package.json')
const SOURCE_MAP = /\n\/\/# sourceMappingURL=.*\n?$/u
const COMPATIBILITY_DATE = /"compatibility_date":\s*"([\d-]+)"/u
const VERSION_LINE = /^export const WORKER_VERSION = (\d+)$/mu
const PACKAGE_VERSION = /^ {4}"version": "\d+\.\d+\.\d+",$/mu

const recordSchema = z.object({ version: z.int(), hash: z.string() })
type VersionRecord = z.infer<typeof recordSchema>

const compatibilityDate = readFileSync(join(root, 'wrangler.jsonc'), 'utf8').match(
    COMPATIBILITY_DATE
)?.[1]
if (!compatibilityDate) throw new Error('wrangler.jsonc has no compatibility_date')

function sourceVersion() {
    const found = readFileSync(contractFile, 'utf8').match(VERSION_LINE)?.[1]
    if (!found) throw new Error('shared/contract.ts has no WORKER_VERSION')
    return Number(found)
}

function recorded(): VersionRecord {
    return recordSchema.parse(JSON.parse(readFileSync(recordFile, 'utf8')))
}

const hashOf = (code: string) =>
    createHash('sha256').update(`${compatibilityDate}\n${code}`).digest('hex')

function workerModule() {
    const outdir = mkdtempSync(join(tmpdir(), 'mail-worker-build-'))
    try {
        execFileSync(bin('wrangler'), ['deploy', '--dry-run', '--outdir', outdir], {
            cwd: root,
            stdio: ['ignore', 'ignore', 'inherit'],
        })
        return readFileSync(join(outdir, 'index.js'), 'utf8').replace(SOURCE_MAP, '\n')
    } finally {
        rmSync(outdir, { recursive: true, force: true })
    }
}

async function check() {
    const record = recorded()
    const version = sourceVersion()
    const built = hashOf(workerModule())
    const bundle = join(dist, 'bundle.js')
    const committed = existsSync(bundle)
        ? hashOf(z.string().parse((await import(pathToFileURL(bundle).href)).WORKER_MODULE))
        : null
    const problems = [
        version === record.version
            ? null
            : `WORKER_VERSION is ${version}, but version.json records ${record.version}. The build sets it.`,
        built === record.hash
            ? null
            : `The Worker's code is not version ${record.version}'s. Run npm run build in worker/.`,
        committed === record.hash
            ? null
            : `dist/bundle.js is not version ${record.version}. Run npm run build in worker/.`,
    ].filter((problem) => problem !== null)
    if (problems.length > 0) throw new Error(problems.join('\n'))
    console.log(`The Worker is version ${version}`)
}

function raiseVersion(record: VersionRecord, code: string) {
    if (sourceVersion() !== record.version) {
        throw new Error(`WORKER_VERSION is not ${record.version}, as version.json records`)
    }
    const version = record.version + 1
    writeFileSync(
        contractFile,
        readFileSync(contractFile, 'utf8').replace(
            VERSION_LINE,
            `export const WORKER_VERSION = ${version}`
        )
    )
    const packageText = readFileSync(packageFile, 'utf8')
    if (!PACKAGE_VERSION.test(packageText)) throw new Error('package.json has no version')
    writeFileSync(
        packageFile,
        packageText.replace(PACKAGE_VERSION, `    "version": "${version}.0.0",`)
    )
    console.log(`The Worker's code changed: version ${version}, from ${hashOf(code).slice(0, 12)}`)
}

function build() {
    const record = recorded()
    let code = workerModule()
    if (hashOf(code) !== record.hash) {
        raiseVersion(record, code)
        code = workerModule()
    }
    const version = sourceVersion()
    writeFileSync(recordFile, `${JSON.stringify({ version, hash: hashOf(code) }, null, 4)}\n`)

    rmSync(dist, { recursive: true, force: true })
    execFileSync(bin('tsc'), ['-p', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' })
    writeFileSync(
        join(dist, 'bundle.js'),
        [
            `export const WORKER_BUNDLE_VERSION = ${version}`,
            `export const WORKER_COMPATIBILITY_DATE = '${compatibilityDate}'`,
            `export const WORKER_MODULE = ${JSON.stringify(code)}`,
            '',
        ].join('\n')
    )
    writeFileSync(
        join(dist, 'bundle.d.ts'),
        [
            "// the mail Worker as one module, which the apps upload to users' accounts",
            `export declare const WORKER_BUNDLE_VERSION: ${version}`,
            `export declare const WORKER_COMPATIBILITY_DATE: '${compatibilityDate}'`,
            'export declare const WORKER_MODULE: string',
            '',
        ].join('\n')
    )
    console.log(`Built version ${version}: ${Math.round(code.length / 1024)} KiB of Worker`)
}

if (process.argv.includes('--check')) await check()
else build()
