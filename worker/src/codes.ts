import type * as z from 'zod/mini'
import {
    LINK_MS,
    MINUTE_MS,
    type PairingRequest,
    type pairingInfoSchema,
} from '../shared/contract.ts'
import { randomToken, sha256Hex } from './signing.ts'

const INVITE_MS = 7 * 24 * 60 * MINUTE_MS
const PAIRING_MS = 5 * MINUTE_MS
const MAX_OPEN_PAIRINGS = 20
const PAIRING_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const PAIRING_LENGTH = 8
const NOT_CODE = /[^0-9A-Z]/gu

type LinkKind = 'link' | 'invite'

export async function createLink(
    sql: SqlStorage,
    input: { kind: LinkKind; userId: string; now: number }
) {
    const code = randomToken(32)
    const expiresAt = input.now + (input.kind === 'link' ? LINK_MS : INVITE_MS)
    sql.exec(
        'INSERT INTO codes (hash, kind, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
        await sha256Hex(code),
        input.kind,
        input.userId,
        input.now,
        expiresAt
    )
    return { code, expiresAt }
}

export async function redeemLink(sql: SqlStorage, code: string, now: number) {
    const hash = await sha256Hex(code)
    const [row] = sql
        .exec<{ user_id: string }>(
            `SELECT user_id FROM codes WHERE hash = ? AND kind IN ('link', 'invite')
                AND used_at IS NULL AND expires_at > ? AND user_id IN (SELECT id FROM users)`,
            hash,
            now
        )
        .toArray()
    if (!row) return null
    sql.exec('UPDATE codes SET used_at = ? WHERE hash = ?', now, hash)
    return row.user_id
}

function pairingCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(PAIRING_LENGTH))
    return Array.from(bytes, (byte) => PAIRING_ALPHABET[byte % PAIRING_ALPHABET.length]).join('')
}

export function normalizePairingCode(input: string) {
    return input.toUpperCase().replace(NOT_CODE, '')
}

export async function startPairing(sql: SqlStorage, request: PairingRequest, now: number) {
    const { open } = sql
        .exec<{ open: number }>(
            "SELECT COUNT(*) AS open FROM codes WHERE kind = 'pairing' AND used_at IS NULL AND expires_at > ?",
            now
        )
        .one()
    if (open >= MAX_OPEN_PAIRINGS) return null
    const code = pairingCode()
    const secret = randomToken(32)
    const expiresAt = now + PAIRING_MS
    sql.exec(
        `INSERT INTO codes (hash, kind, secret_hash, name, platform, created_at, expires_at)
         VALUES (?, 'pairing', ?, ?, ?, ?, ?)`,
        await sha256Hex(code),
        await sha256Hex(secret),
        request.name,
        request.platform,
        now,
        expiresAt
    )
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, secret, expiresAt }
}

type PairingRow = {
    name: string
    platform: string
    created_at: number
    expires_at: number
}

export async function pairingInfo(
    sql: SqlStorage,
    code: string,
    now: number
): Promise<z.input<typeof pairingInfoSchema> | null> {
    const [row] = sql
        .exec<PairingRow>(
            `SELECT name, platform, created_at, expires_at FROM codes
             WHERE hash = ? AND kind = 'pairing' AND user_id IS NULL AND expires_at > ?`,
            await sha256Hex(normalizePairingCode(code)),
            now
        )
        .toArray()
    return row
        ? {
              name: row.name,
              platform: row.platform,
              createdAt: row.created_at,
              expiresAt: row.expires_at,
          }
        : null
}

export async function approvePairing(
    sql: SqlStorage,
    input: { code: string; userId: string; now: number }
) {
    const hash = await sha256Hex(normalizePairingCode(input.code))
    const { rowsWritten } = sql.exec(
        `UPDATE codes SET user_id = ? WHERE hash = ? AND kind = 'pairing' AND user_id IS NULL
            AND used_at IS NULL AND expires_at > ?`,
        input.userId,
        hash,
        input.now
    )
    return rowsWritten > 0
}

export type Claim =
    | { kind: 'waiting'; expiresAt: number }
    | { kind: 'approved'; userId: string; name: string; platform: string }

export async function claimPairing(
    sql: SqlStorage,
    secret: string,
    now: number
): Promise<Claim | null> {
    const secretHash = await sha256Hex(secret)
    const [row] = sql
        .exec<PairingRow & { hash: string; user_id: string | null }>(
            `SELECT hash, user_id, name, platform, created_at, expires_at FROM codes
             WHERE secret_hash = ? AND kind = 'pairing' AND used_at IS NULL AND expires_at > ?
                AND (user_id IS NULL OR user_id IN (SELECT id FROM users))`,
            secretHash,
            now
        )
        .toArray()
    if (!row) return null
    if (row.user_id === null) return { kind: 'waiting', expiresAt: row.expires_at }
    sql.exec('UPDATE codes SET used_at = ? WHERE hash = ?', now, row.hash)
    return { kind: 'approved', userId: row.user_id, name: row.name, platform: row.platform }
}

export function deleteOldCodes(sql: SqlStorage, now: number) {
    sql.exec('DELETE FROM codes WHERE expires_at < ?', now - 24 * 60 * MINUTE_MS)
}
