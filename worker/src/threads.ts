import type * as z from 'zod/mini'
import {
    ATTACHMENT_LINK_SECONDS,
    type attachmentSchema,
    baseAddress,
    type bodySchema,
    type contactSchema,
    type ThreadActionRequest,
    type threadDetailSchema,
    type threadPageSchema,
    type View,
} from '../shared/contract.ts'
import {
    bytesOf,
    type Condition,
    type Place,
    parseSearch,
    type State,
    startOfDay,
} from '../shared/search.ts'
import { LISTED, UNLISTED } from './addresses.ts'
import { addToCounter, jsonIds, queueDeletions } from './db.ts'
import { labelNamed, labelsOfThreads } from './labels.ts'
import { inScope, type Scope, type Viewer } from './people.ts'
import {
    type AttachmentRow,
    MESSAGE_COLUMNS,
    type MessageRow,
    messageDetail,
    THREAD_COLUMNS,
    type ThreadRow,
    threadSummary,
} from './rows.ts'
import { signedFilePath } from './signing.ts'
import { storedText } from './writes.ts'

const PAGE_SIZE = 50
const TRASH_DAYS = 30
const CURSOR = /^(\d+)\.(\d+)$/u
const WHITESPACE = /\s+/u
const IN_IDS = 'IN (SELECT value FROM json_each(?))'

const VIEWS: Record<View, { filter: string; order: 'latest_at' | 'last_sent_at' }> = {
    inbox: { filter: `mailbox = 'inbox' AND ${LISTED}`, order: 'latest_at' },
    other: { filter: `mailbox = 'inbox' AND ${UNLISTED}`, order: 'latest_at' },
    archive: { filter: "mailbox = 'archive'", order: 'latest_at' },
    trash: { filter: "mailbox = 'trash'", order: 'latest_at' },
    starred: { filter: "starred = 1 AND mailbox != 'trash'", order: 'latest_at' },
    sent: { filter: "last_sent_at IS NOT NULL AND mailbox != 'trash'", order: 'last_sent_at' },
}

type ThreadPage = z.input<typeof threadPageSchema>
type Reader = Pick<Viewer, 'userId' | 'scope'>

export type ListSource = { kind: 'view'; view: View } | { kind: 'label'; label: number }

type List = (typeof VIEWS)[View] & { args: number[] }

function listOf(source: ListSource): List {
    switch (source.kind) {
        case 'view':
            return { ...VIEWS[source.view], args: [] }
        case 'label':
            return {
                filter: "mailbox != 'trash' AND id IN (SELECT thread_id FROM thread_labels WHERE label_id = ?)",
                order: 'latest_at',
                args: [source.label],
            }
        default: {
            const exhaustive: never = source
            return exhaustive
        }
    }
}

function summaries(sql: SqlStorage, rows: readonly ThreadRow[], userId: string) {
    const labels = labelsOfThreads(
        sql,
        userId,
        rows.map((row) => row.id)
    )
    return rows.map((row) => threadSummary(row, labels.get(row.id) ?? []))
}

function parseCursor(cursor: string | undefined) {
    const match = cursor?.match(CURSOR)
    if (!match) return null
    return { value: Number(match[1]), id: Number(match[2]) }
}

export function listThreads(
    sql: SqlStorage,
    options: {
        source: ListSource
        address: string | undefined
        unread: boolean
        cursor: string | undefined
        reader: Reader
    }
): ThreadPage {
    const { filter, order, args } = listOf(options.source)
    const scoped = inScope(options.reader.scope)
    const conditions = [filter, scoped.clause]
    const bindings: (string | number)[] = [...args, ...scoped.args]
    if (options.unread) conditions.push('unread_count > 0')
    if (options.address) {
        conditions.push('own_address = ?')
        bindings.push(baseAddress(options.address))
    }
    const position = parseCursor(options.cursor)
    if (position) {
        conditions.push(`(${order} < ? OR (${order} = ? AND id < ?))`)
        bindings.push(position.value, position.value, position.id)
    }
    const rows = sql
        .exec<ThreadRow & { sort_value: number }>(
            `SELECT ${THREAD_COLUMNS}, ${order} AS sort_value FROM threads
             WHERE ${conditions.join(' AND ')}
             ORDER BY ${order} DESC, id DESC LIMIT ?`,
            ...bindings,
            PAGE_SIZE + 1
        )
        .toArray()
    const page = rows.slice(0, PAGE_SIZE)
    const last = page.at(-1)
    return {
        threads: summaries(sql, page, options.reader.userId),
        nextCursor: rows.length > PAGE_SIZE && last ? `${last.sort_value}.${last.id}` : null,
    }
}

export async function threadDetail(
    sql: SqlStorage,
    input: { signingKey: string; threadId: number; now: number; reader: Reader }
): Promise<z.input<typeof threadDetailSchema> | null> {
    const { signingKey, threadId, now } = input
    const scoped = inScope(input.reader.scope)
    const [thread] = sql
        .exec<ThreadRow>(
            `SELECT ${THREAD_COLUMNS} FROM threads WHERE id = ? AND ${scoped.clause}`,
            threadId,
            ...scoped.args
        )
        .toArray()
    if (!thread) return null
    const messages = sql
        .exec<MessageRow>(
            `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE thread_id = ? ORDER BY date, id`,
            threadId
        )
        .toArray()
    const attachments = sql
        .exec<AttachmentRow>(
            `SELECT id, message_id, filename, mime_type, size, inline, r2_key FROM attachments
             WHERE message_id IN (SELECT id FROM messages WHERE thread_id = ?) ORDER BY id`,
            threadId
        )
        .toArray()
    const expiresAtSeconds = Math.floor(now / 1000) + ATTACHMENT_LINK_SECONDS
    const byMessage = new Map<number, z.input<typeof attachmentSchema>[]>()
    for (const attachment of attachments) {
        const list = byMessage.get(attachment.message_id) ?? []
        list.push({
            id: String(attachment.id),
            filename: attachment.filename,
            mimeType: attachment.mime_type,
            size: attachment.size,
            inline: attachment.inline === 1,
            url: await signedFilePath(signingKey, attachment.r2_key, expiresAtSeconds),
        })
        byMessage.set(attachment.message_id, list)
    }
    const [summary] = summaries(sql, [thread], input.reader.userId)
    if (!summary) return null
    return {
        thread: summary,
        messages: messages.map((message) =>
            messageDetail(message, byMessage.get(message.id) ?? [])
        ),
    }
}

export function visibleMessage(sql: SqlStorage, messageId: number, scope: Scope) {
    const scoped = inScope(scope)
    const [row] = sql
        .exec<{ body: MessageRow['body']; raw_key: string | null }>(
            `SELECT messages.body, messages.raw_key FROM messages
             JOIN threads ON threads.id = messages.thread_id
             WHERE messages.id = ? AND ${scoped.clause}`,
            messageId,
            ...scoped.args
        )
        .toArray()
    return row ?? null
}

export async function messageBody(
    sql: SqlStorage,
    input: { blobs: R2Bucket; messageId: number; scope: Scope }
): Promise<z.input<typeof bodySchema> | null> {
    const { blobs, messageId } = input
    const row = visibleMessage(sql, messageId, input.scope)
    if (!row) return null
    switch (row.body) {
        case 'pending':
        case 'failed':
            return { kind: row.body }
        case 'html': {
            const html = await storedText(sql, blobs, `body/${messageId}.html`)
            return html === null ? { kind: 'failed' } : { kind: 'html', html }
        }
        case 'text': {
            const text = await storedText(sql, blobs, `body/${messageId}.txt`)
            return text === null ? { kind: 'failed' } : { kind: 'text', text }
        }
        default: {
            const exhaustive: never = row.body
            return exhaustive
        }
    }
}

export function deleteThreads(sql: SqlStorage, threadIds: readonly number[]) {
    const ids = jsonIds(threadIds)
    const inThreads = `thread_id ${IN_IDS}`
    const messages = sql
        .exec<{ id: number; raw_key: string | null; stored_bytes: number }>(
            `SELECT id, raw_key, stored_bytes FROM messages WHERE ${inThreads}`,
            ids
        )
        .toArray()
    const attachments = sql
        .exec<{ r2_key: string }>(
            `SELECT r2_key FROM attachments WHERE message_id IN (SELECT id FROM messages WHERE ${inThreads})`,
            ids
        )
        .toArray()
    queueDeletions(sql, [
        ...messages.flatMap((message) => [`body/${message.id}.txt`, `body/${message.id}.html`]),
        ...messages.flatMap((message) => (message.raw_key === null ? [] : [message.raw_key])),
        ...attachments.map((attachment) => attachment.r2_key),
    ])
    sql.exec(
        `DELETE FROM messages_fts WHERE rowid IN (SELECT id FROM messages WHERE ${inThreads})`,
        ids
    )
    sql.exec(
        `DELETE FROM people_fts WHERE rowid IN (SELECT id FROM messages WHERE ${inThreads})`,
        ids
    )
    sql.exec(
        `DELETE FROM attachments WHERE message_id IN (SELECT id FROM messages WHERE ${inThreads})`,
        ids
    )
    sql.exec(`DELETE FROM messages WHERE ${inThreads}`, ids)
    sql.exec(`DELETE FROM thread_labels WHERE ${inThreads}`, ids)
    sql.exec(`DELETE FROM threads WHERE id ${IN_IDS}`, ids)
    addToCounter(sql, 'r2_bytes', -messages.reduce((sum, message) => sum + message.stored_bytes, 0))
}

export function applyThreadAction(
    sql: SqlStorage,
    input: { request: ThreadActionRequest; now: number; scope: Scope }
) {
    const { request, now } = input
    const { action } = request
    const scoped = inScope(input.scope)
    const threadIds = sql
        .exec<{ id: number }>(
            `SELECT id FROM threads WHERE id ${IN_IDS} AND ${scoped.clause}`,
            jsonIds(request.ids),
            ...scoped.args
        )
        .toArray()
        .map((row) => row.id)
    if (threadIds.length === 0) return
    const ids = jsonIds(threadIds)
    switch (request.action) {
        case 'inbox':
        case 'archive':
            sql.exec(
                `UPDATE threads SET mailbox = ?, trashed_at = NULL WHERE id ${IN_IDS}`,
                action,
                ids
            )
            return
        case 'trash':
            sql.exec(
                `UPDATE threads SET mailbox = 'trash', trashed_at = ? WHERE id ${IN_IDS}`,
                now,
                ids
            )
            return
        case 'delete':
            deleteThreads(sql, threadIds)
            return
        case 'read':
            sql.exec(`UPDATE messages SET read = 1 WHERE read = 0 AND thread_id ${IN_IDS}`, ids)
            sql.exec(`UPDATE threads SET unread_count = 0 WHERE id ${IN_IDS}`, ids)
            return
        case 'unread':
            sql.exec(
                `UPDATE messages SET read = 0 WHERE id IN (
                    SELECT (SELECT m.id FROM messages m WHERE m.thread_id = t.value
                            ORDER BY m.direction = 'in' DESC, m.date DESC, m.id DESC LIMIT 1)
                    FROM json_each(?) t)`,
                ids
            )
            sql.exec(
                `UPDATE threads SET unread_count =
                    (SELECT COUNT(*) FROM messages WHERE messages.thread_id = threads.id AND read = 0)
                 WHERE id ${IN_IDS}`,
                ids
            )
            return
        case 'star':
        case 'unstar':
            sql.exec(
                `UPDATE threads SET starred = ? WHERE id ${IN_IDS}`,
                action === 'star' ? 1 : 0,
                ids
            )
            return
        case 'label':
            sql.exec(
                'INSERT OR IGNORE INTO thread_labels (label_id, thread_id) SELECT ?, value FROM json_each(?)',
                Number(request.label),
                ids
            )
            return
        case 'unlabel':
            sql.exec(
                `DELETE FROM thread_labels WHERE label_id = ? AND thread_id ${IN_IDS}`,
                Number(request.label),
                ids
            )
            return
        default: {
            const exhaustive: never = request
            return exhaustive
        }
    }
}

export function purgeOldTrash(sql: SqlStorage, now: number) {
    const cutoff = now - TRASH_DAYS * 24 * 60 * 60 * 1000
    const ids = sql
        .exec<{ id: number }>('SELECT id FROM threads WHERE trashed_at < ? LIMIT 200', cutoff)
        .toArray()
        .map((row) => row.id)
    if (ids.length > 0) deleteThreads(sql, ids)
    return ids.length
}

type Clause = { sql: string; args: (string | number)[] }

const PLACE_FILTERS: Record<Place, string> = {
    inbox: VIEWS.inbox.filter,
    archive: VIEWS.archive.filter,
    sent: 'last_sent_at IS NOT NULL',
    trash: VIEWS.trash.filter,
    anywhere: '1',
}

const STATE_FILTERS: Record<State, string> = {
    starred: 'starred = 1',
    unread: 'unread_count > 0',
    read: 'unread_count = 0',
}

const WITH_FILE =
    'EXISTS (SELECT 1 FROM attachments WHERE attachments.message_id = messages.id AND attachments.inline = 0)'

const terms = (text: string) =>
    text
        .split(WHITESPACE)
        .filter(Boolean)
        .map((piece) => `"${piece}"*`)

function searchClauses(
    sql: SqlStorage,
    conditions: readonly Condition[],
    context: { userId: string; zone: string }
): Clause[] | null {
    const words: string[] = []
    const without: string[] = []
    const people: string[] = []
    const clauses: Clause[] = []
    let trash = false
    for (const condition of conditions) {
        switch (condition.kind) {
            case 'word':
                words.push(...terms(condition.text))
                break
            case 'without':
                without.push(...terms(condition.text))
                break
            case 'subject':
                words.push(...terms(condition.text).map((term) => `subject : ${term}`))
                break
            case 'from':
                people.push(...terms(condition.text).map((term) => `sender : ${term}`))
                break
            case 'to':
                people.push(...terms(condition.text).map((term) => `recipients : ${term}`))
                break
            case 'larger':
                clauses.push({ sql: 'messages.size > ?', args: [bytesOf(condition.size)] })
                break
            case 'smaller':
                clauses.push({ sql: 'messages.size < ?', args: [bytesOf(condition.size)] })
                break
            case 'after':
                clauses.push({
                    sql: 'messages.date >= ?',
                    args: [startOfDay(condition.day, context.zone)],
                })
                break
            case 'before':
                clauses.push({
                    sql: 'messages.date < ?',
                    args: [startOfDay(condition.day, context.zone)],
                })
                break
            case 'attachment':
                clauses.push({ sql: WITH_FILE, args: [] })
                break
            case 'in':
                trash ||= condition.place === 'trash' || condition.place === 'anywhere'
                clauses.push({ sql: PLACE_FILTERS[condition.place], args: [] })
                break
            case 'is':
                clauses.push({ sql: STATE_FILTERS[condition.state], args: [] })
                break
            case 'label': {
                const label = labelNamed(sql, context.userId, condition.name)
                if (label === null) return null
                clauses.push({
                    sql: 'threads.id IN (SELECT thread_id FROM thread_labels WHERE label_id = ?)',
                    args: [label],
                })
                break
            }
            default: {
                const exhaustive: never = condition
                return exhaustive
            }
        }
    }
    if (words.length > 0) {
        clauses.push({
            sql: 'messages.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)',
            args: [[`(${words.join(' ')})`, ...without.map((term) => `NOT ${term}`)].join(' ')],
        })
    } else if (without.length > 0) {
        clauses.push({
            sql: 'messages.id NOT IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)',
            args: [without.join(' OR ')],
        })
    }
    if (people.length > 0) {
        clauses.push({
            sql: 'messages.id IN (SELECT rowid FROM people_fts WHERE people_fts MATCH ?)',
            args: [people.join(' ')],
        })
    }
    if (!trash) clauses.push({ sql: "threads.mailbox != 'trash'", args: [] })
    return clauses
}

export function searchThreads(
    sql: SqlStorage,
    input: { query: string; zone: string; cursor: string | undefined; reader: Reader }
): ThreadPage {
    const conditions = parseSearch(input.query)
    const clauses =
        conditions.length === 0
            ? null
            : searchClauses(sql, conditions, { userId: input.reader.userId, zone: input.zone })
    if (!clauses) return { threads: [], nextCursor: null }
    const scoped = inScope(input.reader.scope)
    const position = parseCursor(input.cursor)
    const hits = sql
        .exec<{ thread_id: number; latest: number }>(
            `SELECT messages.thread_id AS thread_id, MAX(messages.date) AS latest
             FROM messages
             JOIN threads ON threads.id = messages.thread_id
             WHERE ${clauses.map((clause) => `(${clause.sql})`).join(' AND ')} AND ${scoped.clause}
             GROUP BY messages.thread_id
             ${position ? 'HAVING latest < ? OR (latest = ? AND thread_id < ?)' : ''}
             ORDER BY latest DESC, thread_id DESC LIMIT ?`,
            ...clauses.flatMap((clause) => clause.args),
            ...scoped.args,
            ...(position ? [position.value, position.value, position.id] : []),
            PAGE_SIZE + 1
        )
        .toArray()
    const page = hits.slice(0, PAGE_SIZE)
    const last = page.at(-1)
    const ids = page.map((hit) => hit.thread_id)
    const rows = new Map(
        sql
            .exec<ThreadRow>(
                `SELECT ${THREAD_COLUMNS} FROM threads WHERE id ${IN_IDS}`,
                jsonIds(ids)
            )
            .toArray()
            .map((row) => [row.id, row])
    )
    const found = ids.flatMap((id) => {
        const row = rows.get(id)
        return row ? [row] : []
    })
    return {
        threads: summaries(sql, found, input.reader.userId),
        nextCursor: hits.length > PAGE_SIZE && last ? `${last.latest}.${last.thread_id}` : null,
    }
}

export function listContacts(sql: SqlStorage, scope: Scope): z.input<typeof contactSchema>[] {
    const scoped = inScope(scope, 'contacts.own_address')
    return sql
        .exec<{ address: string; name: string; sent_count: number; last_at: number }>(
            `SELECT address, name, SUM(sent_count) AS sent_count, MAX(last_at) AS last_at
             FROM contacts WHERE ${scoped.clause}
             GROUP BY address ORDER BY sent_count DESC, last_at DESC LIMIT 500`,
            ...scoped.args
        )
        .toArray()
        .map((row) => ({
            address: row.address,
            name: row.name,
            sentCount: row.sent_count,
            lastAt: row.last_at,
        }))
}
