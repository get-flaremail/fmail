import * as z from 'zod/mini'
import { baseAddress, type MailboxSettings, otherMailSchema } from '../shared/contract.ts'

export const LISTED = 'own_address IN (SELECT address FROM addresses)'
export const UNLISTED = 'own_address NOT IN (SELECT address FROM addresses)'

const DEFAULTS: MailboxSettings = { domains: [], otherMail: 'keep' }

const storedSchema = z.object({
    domains: z._default(z.array(z.string()), []),
    otherMail: z._default(otherMailSchema, 'keep'),
})

export function listedAddresses(sql: SqlStorage) {
    return sql
        .exec<{ address: string }>('SELECT address FROM addresses ORDER BY address')
        .toArray()
        .map((row) => row.address)
}

export function isListed(sql: SqlStorage, address: string) {
    return (
        sql.exec('SELECT 1 FROM addresses WHERE address = ?', baseAddress(address)).toArray()
            .length > 0
    )
}

export function unlisted(sql: SqlStorage, addresses: readonly string[]) {
    return addresses.filter((address) => !isListed(sql, address))
}

export function addAddresses(sql: SqlStorage, addresses: readonly string[], now: number) {
    for (const address of addresses) {
        sql.exec(
            'INSERT OR IGNORE INTO addresses (address, added_at) VALUES (?, ?)',
            baseAddress(address),
            now
        )
    }
}

export function removeAddress(sql: SqlStorage, address: string) {
    const base = baseAddress(address)
    sql.exec('DELETE FROM user_addresses WHERE address = ?', base)
    return sql.exec('DELETE FROM addresses WHERE address = ? RETURNING address', base).toArray()
        .length
}

export function readMailbox(sql: SqlStorage): MailboxSettings {
    const [row] = sql
        .exec<{ value: string }>("SELECT value FROM settings WHERE key = 'mailbox'")
        .toArray()
    if (!row) return DEFAULTS
    const parsed = storedSchema.safeParse(JSON.parse(row.value))
    return parsed.success ? parsed.data : DEFAULTS
}

export function writeMailbox(sql: SqlStorage, settings: MailboxSettings) {
    sql.exec(
        "INSERT INTO settings (key, value) VALUES ('mailbox', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        JSON.stringify(settings)
    )
}

export function mailboxDomains(sql: SqlStorage) {
    const fromAddresses = listedAddresses(sql).map((address) =>
        address.slice(address.lastIndexOf('@') + 1)
    )
    return [...new Set([...readMailbox(sql).domains, ...fromAddresses])].sort()
}
