import type * as z from 'zod/mini'
import {
    type DevicePatch,
    type deviceSchema,
    type EnrollRequest,
    type Platform,
    TOUCH_INTERVAL_MS,
} from '../shared/contract.ts'
import type { Viewer } from './people.ts'
import { randomToken } from './signing.ts'

type DeviceRow = {
    id: string
    user_id: string
    name: string
    platform: Platform
    push_token: string | null
    push_preview: number
    push_excerpt: number
    created_at: number
    last_seen_at: number
}

export function touchDevice(sql: SqlStorage, id: string, now: number) {
    const [row] = sql
        .exec<{ last_seen_at: number }>('SELECT last_seen_at FROM devices WHERE id = ?', id)
        .toArray()
    if (!row) return false
    if (now - row.last_seen_at > TOUCH_INTERVAL_MS) {
        sql.exec('UPDATE devices SET last_seen_at = ? WHERE id = ?', now, id)
    }
    return true
}

export function addDevice(
    sql: SqlStorage,
    input: { userId: string; device: EnrollRequest; now: number }
) {
    const id = randomToken()
    sql.exec(
        'INSERT INTO devices (id, user_id, name, platform, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        input.userId,
        input.device.name,
        input.device.platform,
        input.now,
        input.now
    )
    return id
}

export function enroll(
    sql: SqlStorage,
    input: { secretHash: string; ownerId: string; device: EnrollRequest; now: number }
) {
    const [used] = sql
        .exec('SELECT 1 FROM enrollments WHERE secret_hash = ?', input.secretHash)
        .toArray()
    if (used) return null
    sql.exec(
        'INSERT INTO enrollments (secret_hash, used_at) VALUES (?, ?)',
        input.secretHash,
        input.now
    )
    return addDevice(sql, { userId: input.ownerId, device: input.device, now: input.now })
}

export function listDevices(sql: SqlStorage, viewer: Viewer): z.input<typeof deviceSchema>[] {
    const own = viewer.role === 'owner' ? '1' : 'user_id = ?'
    return sql
        .exec<DeviceRow>(
            `SELECT * FROM devices WHERE ${own} ORDER BY last_seen_at DESC`,
            ...(viewer.role === 'owner' ? [] : [viewer.userId])
        )
        .toArray()
        .map((row) => ({
            id: row.id,
            name: row.name,
            platform: row.platform,
            createdAt: row.created_at,
            lastSeenAt: row.last_seen_at,
            current: row.id === viewer.deviceId,
            push: row.push_token !== null,
            pushPreview: row.push_preview === 1,
            pushExcerpt: row.push_excerpt === 1,
            userId: row.user_id,
        }))
}

export function updateDevice(sql: SqlStorage, id: string, patch: DevicePatch) {
    if (patch.name !== undefined)
        sql.exec('UPDATE devices SET name = ? WHERE id = ?', patch.name, id)
    if (patch.pushToken !== undefined) {
        sql.exec('UPDATE devices SET push_token = ? WHERE id = ?', patch.pushToken, id)
    }
    if (patch.pushPreview !== undefined) {
        sql.exec('UPDATE devices SET push_preview = ? WHERE id = ?', patch.pushPreview ? 1 : 0, id)
    }
    if (patch.pushExcerpt !== undefined) {
        sql.exec('UPDATE devices SET push_excerpt = ? WHERE id = ?', patch.pushExcerpt ? 1 : 0, id)
    }
}

export function removeDevice(sql: SqlStorage, viewer: Viewer, id: string) {
    const { rowsWritten } =
        viewer.role === 'owner'
            ? sql.exec('DELETE FROM devices WHERE id = ?', id)
            : sql.exec('DELETE FROM devices WHERE id = ? AND user_id = ?', id, viewer.userId)
    return rowsWritten > 0
}
