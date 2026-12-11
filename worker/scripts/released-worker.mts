import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { bin } from './bin.mts'

const [phone, commit] = process.argv.slice(2)
if (!(phone && commit)) throw new Error('Give the path of the phone app and a commit')
const root = fileURLToPath(new URL('..', import.meta.url))
const SOURCE_MAP = /\n\/\/# sourceMappingURL=.*\n?$/u
const VERSION = /WORKER_VERSION = (\d+)/u
const COMPATIBILITY_DATE = /"compatibility_date":\s*"([\d-]+)"/u

// inside this repo, so that the old source finds this repo's packages
mkdirSync(join(root, '.workspace'), { recursive: true })
const folder = mkdtempSync(join(root, '.workspace/released-'))
try {
    const archive = execFileSync('git', [
        '-C',
        resolve(phone),
        'archive',
        commit,
        'worker',
        'shared',
    ])
    execFileSync('tar', ['-x', '-C', folder], { input: archive })
    const version = readFileSync(join(folder, 'shared/contract.ts'), 'utf8').match(VERSION)?.[1]
    const config = join(folder, 'worker/wrangler.jsonc')
    const compatibilityDate = readFileSync(config, 'utf8').match(COMPATIBILITY_DATE)?.[1]
    if (!(version && compatibilityDate)) throw new Error('The commit holds no mail Worker')
    const outdir = join(folder, 'out')
    execFileSync(bin('wrangler'), ['deploy', '--dry-run', '--outdir', outdir, '--config', config], {
        cwd: folder,
        stdio: ['ignore', 'ignore', 'inherit'],
    })
    const code = readFileSync(join(outdir, 'index.js'), 'utf8').replace(SOURCE_MAP, '\n')
    const target = join(root, 'testing/released')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'worker.js'), code)
    const short = execFileSync('git', ['-C', resolve(phone), 'rev-parse', '--short', commit], {
        encoding: 'utf8',
    }).trim()
    writeFileSync(
        join(target, 'worker.json'),
        `${JSON.stringify({ version: Number(version), compatibilityDate, commit: short }, null, 4)}\n`
    )
    console.log(`Wrote Worker ${version} from commit ${short}`)
} finally {
    rmSync(folder, { recursive: true, force: true })
}
