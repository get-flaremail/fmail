import type * as z from 'zod/mini'
import {
    baseAddress,
    type meSchema,
    type Role,
    type UserCreate,
    type UserPatch,
    type userSchema,
} from '../shared/contract.ts'
import { listedAddresses } from './addresses.ts'
import type { StoredPassword } from './passwords.ts'
import { randomToken } from './signing.ts'

export type Scope = { kind: 'all' } | { kind: 'addresses'; addresses: readonly string[] }

export interface Viewer {
    userId: string
    deviceId: string
    role: Role
    scope: Scope
}

export function inScope(
    scope: Scope,
    column = 'threads.own_address'
): { clause: string; args: string[] } {
    switch (scope.kind) {
        case 'all':
            return { clause: '1', args: [] }
        case 'addresses':
            return {
                clause: `${column} IN (SELECT value FROM json_each(?))`,
                args: [JSON.stringify(scope.addresses)],
            }
        default: {
            const exhaustive: never = scope
            return exhaustive
        }
    }
}

export function hasAddress(scope: Scope, address: string) {
    return scope.kind === 'all' || scope.addresses.includes(baseAddress(address))
}

function addressesOf(sql: SqlStorage, userId: string) {
    return sql
        .exec<{ address: string }>(
            'SELECT address FROM user_addresses WHERE user_id = ? ORDER BY address',
            userId
        )
        .toArray()
        .map((row) => row.address)
}

export function viewerOf(sql: SqlStorage, deviceId: string): Viewer | null {
    const [row] = sql
        .exec<{ user_id: string; role: Role }>(
            'SELECT devices.user_id, users.role FROM devices JOIN users ON users.id = devices.user_id WHERE devices.id = ?',
            deviceId
        )
        .toArray()
    if (!row) return null
    return {
        userId: row.user_id,
        deviceId,
        role: row.role,
        scope:
            row.role === 'owner'
                ? { kind: 'all' }
                : { kind: 'addresses', addresses: addressesOf(sql, row.user_id) },
    }
}

export function signInOf(sql: SqlStorage, userId: string) {
    const row = sql
        .exec<{ username: string | null; password_hash: string | null }>(
            'SELECT username, password_hash FROM users WHERE id = ?',
            userId
        )
        .one()
    return { username: row.username, hasPassword: row.password_hash !== null }
}

export function me(sql: SqlStorage, viewer: Viewer): z.input<typeof meSchema> {
    const { name } = sql
        .exec<{ name: string }>('SELECT name FROM users WHERE id = ?', viewer.userId)
        .one()
    return {
        id: viewer.userId,
        name,
        role: viewer.role,
        addresses: viewer.scope.kind === 'all' ? listedAddresses(sql) : [...viewer.scope.addresses],
        deviceId: viewer.deviceId,
        ...signInOf(sql, viewer.userId),
    }
}

export function firstOwner(sql: SqlStorage) {
    return sql
        .exec<{ id: string }>(
            "SELECT id FROM users WHERE role = 'owner' ORDER BY created_at, id LIMIT 1"
        )
        .one().id
}

export function userExists(sql: SqlStorage, userId: string) {
    return sql.exec('SELECT 1 FROM users WHERE id = ?', userId).toArray().length > 0
}

type UserRow = {
    id: string
    name: string
    role: Role
    created_at: number
    devices: number
    username: string | null
    has_password: number
}

export function listUsers(sql: SqlStorage): z.input<typeof userSchema>[] {
    return sql
        .exec<UserRow>(
            `SELECT id, name, role, created_at, username, password_hash IS NOT NULL AS has_password,
                (SELECT COUNT(*) FROM devices WHERE devices.user_id = users.id) AS devices
             FROM users ORDER BY role = 'owner' DESC, created_at, id`
        )
        .toArray()
        .map((row) => ({
            id: row.id,
            name: row.name,
            role: row.role,
            addresses: row.role === 'owner' ? [] : addressesOf(sql, row.id),
            devices: row.devices,
            createdAt: row.created_at,
            username: row.username,
            hasPassword: row.has_password === 1,
        }))
}

function usernameTaken(sql: SqlStorage, username: string, except = '') {
    return (
        sql.exec('SELECT 1 FROM users WHERE username = ? AND id != ?', username, except).toArray()
            .length > 0
    )
}

export function setUsername(sql: SqlStorage, id: string, username: string) {
    if (usernameTaken(sql, username, id)) return false
    sql.exec('UPDATE users SET username = ? WHERE id = ?', username, id)
    return true
}

export function setPassword(sql: SqlStorage, id: string, password: StoredPassword | null) {
    sql.exec(
        'UPDATE users SET password_salt = ?, password_rounds = ?, password_hash = ? WHERE id = ?',
        password?.salt ?? null,
        password?.rounds ?? null,
        password?.hash ?? null,
        id
    )
}

export function signOutPerson(sql: SqlStorage, id: string) {
    sql.exec('DELETE FROM devices WHERE user_id = ?', id)
    sql.exec('DELETE FROM codes WHERE user_id = ?', id)
}

function setAddresses(sql: SqlStorage, userId: string, addresses: readonly string[]) {
    sql.exec('DELETE FROM user_addresses WHERE user_id = ?', userId)
    for (const address of new Set(addresses.map(baseAddress))) {
        sql.exec('INSERT INTO user_addresses (user_id, address) VALUES (?, ?)', userId, address)
    }
}

export function createUser(
    sql: SqlStorage,
    input: UserCreate,
    password: StoredPassword | null,
    now: number
) {
    if (usernameTaken(sql, input.username)) return null
    const id = randomToken()
    sql.exec(
        'INSERT INTO users (id, name, role, created_at, username) VALUES (?, ?, ?, ?, ?)',
        id,
        input.name,
        input.role,
        now,
        input.username
    )
    setPassword(sql, id, password)
    setAddresses(sql, id, input.role === 'owner' ? [] : input.addresses)
    return id
}

function ownerCount(sql: SqlStorage) {
    return sql
        .exec<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role = 'owner'")
        .one().count
}

export type UserChange = 'changed' | 'not_found' | 'last_owner' | 'username_taken'

export function updateUser(sql: SqlStorage, id: string, patch: UserPatch): UserChange {
    const [user] = sql.exec<{ role: Role }>('SELECT role FROM users WHERE id = ?', id).toArray()
    if (!user) return 'not_found'
    const role = patch.role ?? user.role
    if (user.role === 'owner' && role === 'member' && ownerCount(sql) === 1) return 'last_owner'
    if (patch.username !== undefined && !setUsername(sql, id, patch.username)) {
        return 'username_taken'
    }
    if (patch.name !== undefined) sql.exec('UPDATE users SET name = ? WHERE id = ?', patch.name, id)
    if (role !== user.role) sql.exec('UPDATE users SET role = ? WHERE id = ?', role, id)
    if (role === 'owner') setAddresses(sql, id, [])
    else if (patch.addresses !== undefined) setAddresses(sql, id, patch.addresses)
    return 'changed'
}

export function deleteUser(sql: SqlStorage, id: string): UserChange {
    const [user] = sql.exec<{ role: Role }>('SELECT role FROM users WHERE id = ?', id).toArray()
    if (!user) return 'not_found'
    if (user.role === 'owner' && ownerCount(sql) === 1) return 'last_owner'
    sql.exec('DELETE FROM devices WHERE user_id = ?', id)
    sql.exec('DELETE FROM codes WHERE user_id = ?', id)
    sql.exec('DELETE FROM user_addresses WHERE user_id = ?', id)
    sql.exec(
        'DELETE FROM thread_labels WHERE label_id IN (SELECT id FROM labels WHERE user_id = ?)',
        id
    )
    sql.exec('DELETE FROM labels WHERE user_id = ?', id)
    sql.exec("DELETE FROM drafts WHERE user_id = ? AND visibility = 'personal'", id)
    sql.exec('DELETE FROM users WHERE id = ?', id)
    return 'changed'
}

export function renameUser(sql: SqlStorage, id: string, name: string) {
    sql.exec('UPDATE users SET name = ? WHERE id = ?', name, id)
}
