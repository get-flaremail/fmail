import { baseAddress, type Settings } from '../shared/contract.ts'

export interface Copy {
    to: string
    refused: boolean
}

export function copyFor(settings: Pick<Settings, 'forwardCopies'>, to: string, listed: boolean) {
    const own = settings.forwardCopies[to] ?? settings.forwardCopies[baseAddress(to)]
    if (own) return own
    if (listed) return null
    return settings.forwardCopies[`*@${to.slice(to.lastIndexOf('@') + 1)}`] ?? null
}

export function refusedCopies(sql: SqlStorage) {
    return new Set(
        sql
            .exec<{ address: string }>('SELECT address FROM copy_refusals')
            .toArray()
            .map((row) => row.address)
    )
}

// Cloudflare forwards only to addresses that the account verified
export function recordCopy(sql: SqlStorage, to: string, forwarded: boolean, now: number) {
    if (forwarded) {
        sql.exec('DELETE FROM copy_refusals WHERE address = ?', to)
        return
    }
    sql.exec(
        'INSERT INTO copy_refusals (address, refused_at) VALUES (?, ?) ON CONFLICT(address) DO UPDATE SET refused_at = excluded.refused_at',
        to,
        now
    )
}
