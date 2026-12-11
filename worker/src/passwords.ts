// The device stretches the password and sends the key, and the mailbox checks a SHA-256 of it,
// which fits the free plan's 10 ms of CPU
import type * as z from 'zod/mini'
import { type newPasswordSchema, PASSWORD_ROUNDS } from '../shared/contract.ts'
import { hmacSalt, sameSecret, sha256Hex } from './signing.ts'

type NewPassword = z.infer<typeof newPasswordSchema>

const MINUTE_MS = 60_000
const QUIET_MS = 15 * MINUTE_MS
const NAME_TRIES = 10
const ADDRESS_TRIES = 30
const LONGEST_WAIT_MS = 60 * MINUTE_MS
const ADDRESS_WAIT_MS = 15 * MINUTE_MS

type PasswordRow = {
    id: string
    password_salt: string | null
    password_rounds: number | null
    password_hash: string | null
}

function personNamed(sql: SqlStorage, username: string) {
    const [row] = sql
        .exec<PasswordRow>(
            'SELECT id, password_salt, password_rounds, password_hash FROM users WHERE username = ?',
            username
        )
        .toArray()
    return row ?? null
}

const decoySaltForUnknownName = ({ secret, username }: { secret: string; username: string }) =>
    hmacSalt(secret, `password-salt:${username}`)

export async function passwordParams(
    sql: SqlStorage,
    { secret, username }: { secret: string; username: string }
) {
    const person = personNamed(sql, username)
    if (person?.password_salt && person.password_rounds) {
        return { salt: person.password_salt, rounds: person.password_rounds }
    }
    return { salt: await decoySaltForUnknownName({ secret, username }), rounds: PASSWORD_ROUNDS }
}

export async function storedPassword(password: NewPassword) {
    return { salt: password.salt, rounds: password.rounds, hash: await sha256Hex(password.key) }
}

export type StoredPassword = Awaited<ReturnType<typeof storedPassword>>

function waitLeft(sql: SqlStorage, key: string, now: number) {
    const [row] = sql
        .exec<{ blocked_until: number }>(
            'SELECT blocked_until FROM login_failures WHERE key = ?',
            key
        )
        .toArray()
    return Math.max(0, (row?.blocked_until ?? 0) - now)
}

const nameWait = (over: number) => Math.min(MINUTE_MS * 2 ** over, LONGEST_WAIT_MS)
const addressWait = () => ADDRESS_WAIT_MS

function countFailure(
    sql: SqlStorage,
    key: string,
    now: number,
    limit: { tries: number; wait: (over: number) => number }
) {
    const [row] = sql
        .exec<{ count: number; last_at: number }>(
            'SELECT count, last_at FROM login_failures WHERE key = ?',
            key
        )
        .toArray()
    const count = row && now - row.last_at <= QUIET_MS ? row.count + 1 : 1
    const blockedUntil = count >= limit.tries ? now + limit.wait(count - limit.tries) : 0
    sql.exec(
        `INSERT INTO login_failures (key, count, last_at, blocked_until) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET count = excluded.count, last_at = excluded.last_at,
            blocked_until = excluded.blocked_until`,
        key,
        count,
        now,
        blockedUntil
    )
}

export type PasswordCheck =
    | { kind: 'right'; userId: string }
    | { kind: 'wrong' }
    | { kind: 'wait'; seconds: number }

export async function checkPassword(
    sql: SqlStorage,
    input: { username: string; key: string; address: string; now: number }
): Promise<PasswordCheck> {
    const nameKey = `name:${input.username}`
    const addressKey = `address:${input.address}`
    const wait = Math.max(waitLeft(sql, nameKey, input.now), waitLeft(sql, addressKey, input.now))
    if (wait > 0) return { kind: 'wait', seconds: Math.ceil(wait / 1000) }
    const person = personNamed(sql, input.username)
    const hash = await sha256Hex(input.key)
    if (person?.password_hash && (await sameSecret(hash, person.password_hash))) {
        sql.exec('DELETE FROM login_failures WHERE key = ?', nameKey)
        return { kind: 'right', userId: person.id }
    }
    countFailure(sql, nameKey, input.now, { tries: NAME_TRIES, wait: nameWait })
    countFailure(sql, addressKey, input.now, { tries: ADDRESS_TRIES, wait: addressWait })
    return { kind: 'wrong' }
}

export function deleteOldFailures(sql: SqlStorage, now: number) {
    sql.exec(
        'DELETE FROM login_failures WHERE last_at < ? AND blocked_until < ?',
        now - QUIET_MS,
        now
    )
}
