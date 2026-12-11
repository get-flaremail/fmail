import type * as z from 'zod/mini'
import {
    type LabelColor,
    type LabelInput,
    type LabelPatch,
    type labelSchema,
    MAX_LABELS,
} from '../shared/contract.ts'
import { jsonIds } from './db.ts'
import { inScope, type Viewer } from './people.ts'

type LabelRow = { id: number; name: string; color: LabelColor }
type LabelOutput = z.input<typeof labelSchema>

export type LabelChange =
    | { kind: 'changed'; label: LabelOutput }
    | { kind: 'not_found' }
    | { kind: 'name_taken' }
    | { kind: 'too_many' }

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const sameName = new Intl.Collator(undefined, { sensitivity: 'accent' })

function labelOf(row: LabelRow): LabelOutput {
    return { id: String(row.id), name: row.name, color: row.color }
}

function rowsOf(sql: SqlStorage, userId: string) {
    return sql
        .exec<LabelRow>('SELECT id, name, color FROM labels WHERE user_id = ?', userId)
        .toArray()
}

function nameTaken(rows: readonly LabelRow[], name: string, except?: number) {
    return rows.some((row) => row.id !== except && sameName.compare(row.name, name) === 0)
}

export function listLabels(sql: SqlStorage, userId: string) {
    return rowsOf(sql, userId)
        .toSorted((a, b) => byName.compare(a.name, b.name) || a.id - b.id)
        .map(labelOf)
}

export function ownsLabel(sql: SqlStorage, userId: string, labelId: number) {
    return (
        sql.exec('SELECT 1 FROM labels WHERE id = ? AND user_id = ?', labelId, userId).toArray()
            .length > 0
    )
}

export function labelNamed(sql: SqlStorage, userId: string, name: string) {
    return rowsOf(sql, userId).find((row) => sameName.compare(row.name, name) === 0)?.id ?? null
}

export function createLabel(
    sql: SqlStorage,
    input: { userId: string; label: LabelInput; now: number }
): LabelChange {
    const rows = rowsOf(sql, input.userId)
    if (rows.length >= MAX_LABELS) return { kind: 'too_many' }
    if (nameTaken(rows, input.label.name)) return { kind: 'name_taken' }
    const row = sql
        .exec<LabelRow>(
            'INSERT INTO labels (user_id, name, color, created_at) VALUES (?, ?, ?, ?) RETURNING id, name, color',
            input.userId,
            input.label.name,
            input.label.color,
            input.now
        )
        .one()
    return { kind: 'changed', label: labelOf(row) }
}

export function updateLabel(
    sql: SqlStorage,
    input: { userId: string; labelId: number; patch: LabelPatch }
): LabelChange {
    const rows = rowsOf(sql, input.userId)
    const current = rows.find((row) => row.id === input.labelId)
    if (!current) return { kind: 'not_found' }
    const next = {
        id: current.id,
        name: input.patch.name ?? current.name,
        color: input.patch.color ?? current.color,
    }
    if (nameTaken(rows, next.name, current.id)) return { kind: 'name_taken' }
    sql.exec('UPDATE labels SET name = ?, color = ? WHERE id = ?', next.name, next.color, next.id)
    return { kind: 'changed', label: labelOf(next) }
}

export function deleteLabel(sql: SqlStorage, input: { userId: string; labelId: number }) {
    if (!ownsLabel(sql, input.userId, input.labelId)) return false
    sql.exec('DELETE FROM thread_labels WHERE label_id = ?', input.labelId)
    sql.exec('DELETE FROM labels WHERE id = ?', input.labelId)
    return true
}

export function labelsOfThreads(sql: SqlStorage, userId: string, threadIds: readonly number[]) {
    const labels = new Map<number, string[]>()
    if (threadIds.length === 0) return labels
    const rows = sql
        .exec<{ thread_id: number; label_id: number }>(
            `SELECT thread_labels.thread_id, thread_labels.label_id FROM thread_labels
             JOIN labels ON labels.id = thread_labels.label_id
             WHERE labels.user_id = ? AND thread_labels.thread_id IN (SELECT value FROM json_each(?))`,
            userId,
            jsonIds(threadIds)
        )
        .toArray()
    for (const row of rows) {
        labels.set(row.thread_id, [...(labels.get(row.thread_id) ?? []), String(row.label_id)])
    }
    return labels
}

export function unreadByLabel(sql: SqlStorage, viewer: Pick<Viewer, 'userId' | 'scope'>) {
    const scoped = inScope(viewer.scope)
    return Object.fromEntries(
        sql
            .exec<{ label_id: number; count: number }>(
                `SELECT thread_labels.label_id AS label_id, COUNT(*) AS count FROM thread_labels
                 JOIN labels ON labels.id = thread_labels.label_id
                 JOIN threads ON threads.id = thread_labels.thread_id
                 WHERE labels.user_id = ? AND threads.unread_count > 0
                   AND threads.mailbox != 'trash' AND ${scoped.clause}
                 GROUP BY thread_labels.label_id`,
                viewer.userId,
                ...scoped.args
            )
            .toArray()
            .map((row) => [String(row.label_id), row.count])
    )
}
