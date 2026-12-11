import * as z from 'zod/mini'
import { WORKER_VERSION } from '../shared/contract.ts'

const DAY_SECONDS = 24 * 60 * 60

const releaseSchema = z.object({ worker: z.number(), id: z.string() })
type Release = z.infer<typeof releaseSchema>

const knownSchema = z.object({ release: z.nullable(releaseSchema), checkedAt: z.number() })
type Known = z.infer<typeof knownSchema>

function readKnown(sql: SqlStorage) {
    const [row] = sql
        .exec<{ value: string }>("SELECT value FROM settings WHERE key = 'release'")
        .toArray()
    const parsed = row ? knownSchema.safeParse(JSON.parse(row.value)) : null
    return parsed?.success ? parsed.data : null
}

function writeKnown(sql: SqlStorage, known: Known) {
    sql.exec(
        "INSERT INTO settings (key, value) VALUES ('release', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        JSON.stringify(known)
    )
}

async function fetchRelease(setupUrl: string): Promise<Release | null> {
    try {
        const response = await fetch(new URL('/release/release.json', setupUrl), {
            signal: AbortSignal.timeout(5000),
        })
        const release = releaseSchema.safeParse(await response.json())
        return response.ok && release.success ? release.data : null
    } catch {
        return null
    }
}

async function publishedRelease(sql: SqlStorage, env: Env, setupUrl: string, now: number) {
    const keepFor = (Number(env.RELEASE_CHECK_SECONDS) || DAY_SECONDS) * 1000
    const known = readKnown(sql)
    if (known && now - known.checkedAt < keepFor) return known.release
    writeKnown(sql, { release: known?.release ?? null, checkedAt: now })
    const release = await fetchRelease(setupUrl)
    if (!release) return known?.release ?? null
    writeKnown(sql, { release, checkedAt: now })
    return release
}

export async function upgradeAvailable(sql: SqlStorage, env: Env, now: number) {
    if (!env.SETUP_URL) return false
    const release = await publishedRelease(sql, env, env.SETUP_URL, now)
    if (!release) return false
    return release.worker === WORKER_VERSION
        ? release.id !== (env.WEB_RELEASE ?? null)
        : release.worker > WORKER_VERSION
}
