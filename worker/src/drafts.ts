import * as z from 'zod/mini'
import {
    baseAddress,
    type DraftAuthor,
    type DraftSave,
    type DraftVisibility,
    draftContentSchema,
    type draftSchema,
    draftSummarySchema,
    MAX_DRAFTS,
    type SendContext,
} from '../shared/contract.ts'
import { MAX_ROW_TEXT_BYTES } from './db.ts'
import { sendState } from './outbox.ts'
import { hasAddress, inScope, type Scope, type Viewer } from './people.ts'

export const DRAFT_UPLOADS = `SELECT json_extract(file.value, '$.id')
    FROM drafts, json_each(drafts.content, '$.files') AS file`

const COLUMNS = `drafts.id, drafts.rev, drafts.thread_id, drafts.updated_at, drafts.visibility,
    drafts.user_id, users.name AS author_name, users.username AS author_username`
const FROM = 'FROM drafts LEFT JOIN users ON users.id = drafts.user_id'
const SELECT = `SELECT ${COLUMNS}, drafts.content ${FROM}`
const SUMMARY = `json_object(
        'from', json_extract(drafts.content, '$.from'),
        'to', json_extract(drafts.content, '$.to'),
        'cc', json_extract(drafts.content, '$.cc'),
        'bcc', json_extract(drafts.content, '$.bcc'),
        'subject', json_extract(drafts.content, '$.subject'),
        'snippet', substr(json_extract(drafts.content, '$.text'), 1, 300),
        'attachmentCount', (SELECT COUNT(*) FROM json_each(drafts.content, '$.files')
            WHERE NOT json_extract(value, '$.inline'))
    ) AS summary`
const summaryContentSchema = z.pick(draftSummarySchema, {
    from: true,
    to: true,
    cc: true,
    bcc: true,
    subject: true,
    snippet: true,
    attachmentCount: true,
})
const encoder = new TextEncoder()

type DraftHead = {
    id: string
    rev: number
    thread_id: number | null
    updated_at: number
    visibility: DraftVisibility
    user_id: string
    author_name: string | null
    author_username: string | null
}
type DraftRow = DraftHead & { content: string }

type Reader = Pick<Viewer, 'userId' | 'scope'>

function visibleTo(reader: Reader) {
    const scoped = inScope(reader.scope, 'drafts.from_address')
    return {
        clause: `(drafts.user_id = ? OR (drafts.visibility = 'public' AND ${scoped.clause}))`,
        args: [reader.userId, ...scoped.args],
    }
}

function authorOf(row: DraftHead, reader: Reader): DraftAuthor {
    if (row.user_id === reader.userId) return { kind: 'me' }
    if (row.author_name === null) return { kind: 'removed' }
    return { kind: 'other', name: row.author_name || row.author_username || '' }
}

export type DraftChange =
    | { kind: 'saved'; rev: number; updatedAt: number }
    | { kind: 'changed' }
    | { kind: 'not_found' }
    | { kind: 'forbidden' }
    | { kind: 'not_author' }
    | { kind: 'too_large' }
    | { kind: 'too_many' }

function headOf(row: DraftHead, reader: Reader) {
    return {
        id: row.id,
        rev: row.rev,
        updatedAt: row.updated_at,
        threadId: row.thread_id === null ? null : String(row.thread_id),
        visibility: row.visibility,
        author: authorOf(row, reader),
    }
}

function draftOf(row: DraftRow, reader: Reader): z.input<typeof draftSchema> | null {
    const content = draftContentSchema.safeParse(JSON.parse(row.content))
    return content.success ? { ...headOf(row, reader), content: content.data } : null
}

export function listDrafts(sql: SqlStorage, reader: Reader) {
    const visible = visibleTo(reader)
    return sql
        .exec<DraftRow>(
            `${SELECT} WHERE ${visible.clause} ORDER BY drafts.updated_at DESC`,
            ...visible.args
        )
        .toArray()
        .flatMap((row) => {
            const draft = draftOf(row, reader)
            return draft ? [draft] : []
        })
}

export function listDraftSummaries(
    sql: SqlStorage,
    reader: Reader
): z.input<typeof draftSummarySchema>[] {
    const visible = visibleTo(reader)
    return sql
        .exec<DraftHead & { summary: string }>(
            `SELECT ${COLUMNS}, ${SUMMARY} ${FROM} WHERE ${visible.clause}
             ORDER BY drafts.updated_at DESC`,
            ...visible.args
        )
        .toArray()
        .flatMap((row) => {
            const summary = summaryContentSchema.safeParse(JSON.parse(row.summary))
            return summary.success ? [{ ...headOf(row, reader), ...summary.data }] : []
        })
}

export function countDrafts(sql: SqlStorage, reader: Reader) {
    const visible = visibleTo(reader)
    return sql
        .exec<{ count: number }>(
            `SELECT COUNT(*) AS count FROM drafts WHERE ${visible.clause}`,
            ...visible.args
        )
        .one().count
}

export function getDraft(sql: SqlStorage, reader: Reader, id: string) {
    const visible = visibleTo(reader)
    const [row] = sql
        .exec<DraftRow>(`${SELECT} WHERE drafts.id = ? AND ${visible.clause}`, id, ...visible.args)
        .toArray()
    return row ? draftOf(row, reader) : null
}

function threadOf(sql: SqlStorage, context: SendContext, scope: Scope) {
    if (context.kind === 'new') return null
    const scoped = inScope(scope)
    const [row] = sql
        .exec<{ thread_id: number }>(
            `SELECT messages.thread_id FROM messages JOIN threads ON threads.id = messages.thread_id
             WHERE messages.id = ? AND ${scoped.clause}`,
            Number(context.messageId),
            ...scoped.args
        )
        .toArray()
    return row?.thread_id ?? null
}

export function draftRev(sql: SqlStorage, reader: Reader, id: string) {
    const visible = visibleTo(reader)
    const [row] = sql
        .exec<{ rev: number }>(
            `SELECT rev FROM drafts WHERE id = ? AND ${visible.clause}`,
            id,
            ...visible.args
        )
        .toArray()
    return row?.rev ?? 0
}

export function saveDraft(
    sql: SqlStorage,
    input: { viewer: Reader; id: string; save: DraftSave; now: number }
): DraftChange {
    const { viewer, id, save, now } = input
    if (!hasAddress(viewer.scope, save.content.from.address)) return { kind: 'forbidden' }
    const content = JSON.stringify(save.content)
    if (encoder.encode(content).length > MAX_ROW_TEXT_BYTES) return { kind: 'too_large' }
    const visible = visibleTo(viewer)
    const [current] = sql
        .exec<{ user_id: string; rev: number; visibility: DraftVisibility; visible: number }>(
            `SELECT user_id, rev, visibility, ${visible.clause} AS visible FROM drafts WHERE id = ?`,
            ...visible.args,
            id
        )
        .toArray()
    if (current && !current.visible) return { kind: 'not_found' }
    if (sendState(sql, id, now).kind !== 'none' || (current?.rev ?? 0) !== save.rev) {
        return { kind: 'changed' }
    }
    const visibility = save.visibility ?? current?.visibility ?? 'personal'
    if (current && current.user_id !== viewer.userId && visibility !== current.visibility) {
        return { kind: 'not_author' }
    }
    if (!current) {
        const { count } = sql
            .exec<{ count: number }>(
                'SELECT COUNT(*) AS count FROM drafts WHERE user_id = ?',
                viewer.userId
            )
            .one()
        if (count >= MAX_DRAFTS) return { kind: 'too_many' }
    }
    const rev = save.rev + 1
    sql.exec(
        `INSERT INTO drafts (id, user_id, rev, thread_id, content, updated_at, visibility, from_address)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, thread_id = excluded.thread_id,
            content = excluded.content, updated_at = excluded.updated_at,
            visibility = excluded.visibility, from_address = excluded.from_address`,
        id,
        viewer.userId,
        rev,
        threadOf(sql, save.content.context, viewer.scope),
        content,
        now,
        visibility,
        baseAddress(save.content.from.address)
    )
    return { kind: 'saved', rev, updatedAt: now }
}

export function deleteDraft(sql: SqlStorage, reader: Reader, id: string) {
    const visible = visibleTo(reader)
    return (
        sql
            .exec(
                `DELETE FROM drafts WHERE id = ? AND ${visible.clause} RETURNING id`,
                id,
                ...visible.args
            )
            .toArray().length > 0
    )
}

export function canOpenUpload(sql: SqlStorage, reader: Reader, id: string) {
    const visible = visibleTo(reader)
    return (
        sql
            .exec(
                `SELECT 1 FROM uploads WHERE id = ? AND (user_id = ? OR id IN (${DRAFT_UPLOADS} WHERE ${visible.clause}))`,
                id,
                reader.userId,
                ...visible.args
            )
            .toArray().length > 0
    )
}
