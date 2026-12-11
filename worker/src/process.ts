import PostalMime from 'postal-mime'
import type { AuthResults } from '../shared/contract.ts'
import { htmlToText } from '../shared/text.ts'
import { addToCounter, queueDeletions } from './db.ts'
import { cleanHtml } from './html.ts'
import {
    authResultsOf,
    contentDisposition,
    fallbackFilename,
    normalizeContentId,
    peopleText,
    searchTextOf,
    snippetOf,
} from './mime.ts'
import { peopleOf } from './rows.ts'
import { signedFilePath, signedProxyPath } from './signing.ts'
import { queueMessageReceived } from './webhooks.ts'

const MINUTE_MS = 60_000
const WAITS_MS = [MINUTE_MS, 5 * MINUTE_MS, 30 * MINUTE_MS]
const TRIES = WAITS_MS.length + 1
const encoder = new TextEncoder()

class StorageFailure extends Error {}

async function fromStorage<T>(call: Promise<T>) {
    try {
        return await call
    } catch (error) {
        throw new StorageFailure(String(error))
    }
}

export interface ProcessContext {
    storage: DurableObjectStorage
    blobs: R2Bucket
    signingKey: string
}

type PendingRow = {
    id: number
    thread_id: number
    raw_key: string | null
    process_attempts: number
    subject: string
    from_name: string
    from_address: string
    to_list: string
    cc_list: string
}

interface Part {
    key: string
    filename: string
    mimeType: string
    contentId: string | null
    inline: boolean
    content: ArrayBuffer | Uint8Array | string
    size: number
}

interface Processed {
    html: string | null
    text: string
    parts: Part[]
    auth: AuthResults | null
}

function sizeOf(content: ArrayBuffer | Uint8Array | string) {
    return typeof content === 'string' ? encoder.encode(content).length : content.byteLength
}

async function processMessage(
    context: ProcessContext,
    row: PendingRow,
    rawKey: string
): Promise<Processed> {
    const object = await fromStorage(context.blobs.get(rawKey))
    if (!object) throw new Error('the raw message is missing from R2')
    const email = await PostalMime.parse(await fromStorage(object.arrayBuffer()))
    const parts = email.attachments.map(
        (attachment, index): Part => ({
            key: `att/${row.id}/${index + 1}`,
            filename: attachment.filename ?? fallbackFilename(attachment.mimeType, index),
            mimeType: attachment.mimeType,
            contentId: normalizeContentId(attachment.contentId),
            inline: attachment.related === true,
            content: attachment.content,
            size: sizeOf(attachment.content),
        })
    )
    const inlineLinks = new Map<string, string>()
    for (const part of parts) {
        if (part.contentId)
            inlineLinks.set(part.contentId, await signedFilePath(context.signingKey, part.key))
    }
    const html = email.html
        ? await cleanHtml(email.html, {
              inline: (contentId) => inlineLinks.get(contentId),
              remote: (url) => signedProxyPath(context.signingKey, url),
          })
        : null
    const text = email.text ?? (email.html ? htmlToText(email.html) : '')
    const writes: Promise<unknown>[] = parts.map((part) =>
        context.blobs.put(part.key, part.content, {
            httpMetadata: {
                contentType: part.mimeType,
                contentDisposition: contentDisposition(part.filename),
            },
        })
    )
    writes.push(context.blobs.put(`body/${row.id}.txt`, text))
    if (html !== null) writes.push(context.blobs.put(`body/${row.id}.html`, html))
    await fromStorage(Promise.all(writes))
    return { html, text, parts, auth: authResultsOf(email.headers) }
}

function applyResult(sql: SqlStorage, row: PendingRow, result: Processed) {
    const { html, text, parts, auth } = result
    const keys = [...parts.map((part) => part.key), `body/${row.id}.txt`]
    if (html !== null) keys.push(`body/${row.id}.html`)
    const [current] = sql.exec('SELECT id FROM messages WHERE id = ?', row.id).toArray()
    if (!current) {
        queueDeletions(sql, keys)
        return
    }
    const bytes =
        sizeOf(text) +
        (html === null ? 0 : sizeOf(html)) +
        parts.reduce((sum, part) => sum + part.size, 0)
    const snippet = snippetOf(text)
    sql.exec(
        'UPDATE messages SET body = ?, snippet = ?, auth = ?, stored_bytes = stored_bytes + ? WHERE id = ?',
        html === null ? 'text' : 'html',
        snippet,
        auth === null ? null : JSON.stringify(auth),
        bytes,
        row.id
    )
    for (const part of parts) {
        sql.exec(
            `INSERT INTO attachments (message_id, filename, mime_type, size, content_id, inline, r2_key)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            row.id,
            part.filename,
            part.mimeType,
            part.size,
            part.contentId,
            part.inline ? 1 : 0,
            part.key
        )
    }
    if (parts.some((part) => !part.inline)) {
        sql.exec('UPDATE threads SET has_attachments = 1 WHERE id = ?', row.thread_id)
    }
    const latest = sql
        .exec<{ id: number }>(
            'SELECT id FROM messages WHERE thread_id = ? ORDER BY date DESC, id DESC LIMIT 1',
            row.thread_id
        )
        .one()
    if (latest.id === row.id)
        sql.exec('UPDATE threads SET snippet = ? WHERE id = ?', snippet, row.thread_id)
    const people = [
        { name: row.from_name, address: row.from_address },
        ...peopleOf(row.to_list),
        ...peopleOf(row.cc_list),
    ]
    const filenames = parts.filter((part) => !part.inline).map((part) => part.filename)
    sql.exec(
        'INSERT OR REPLACE INTO messages_fts (rowid, subject, people, body) VALUES (?, ?, ?, ?)',
        row.id,
        row.subject,
        peopleText(people),
        [searchTextOf(text), ...filenames].join(' ')
    )
    addToCounter(sql, 'r2_bytes', bytes)
    queueMessageReceived(sql, { messageId: row.id, text, now: Date.now() })
}

export type Pass = { kind: 'idle' } | { kind: 'waiting' } | { kind: 'done'; messageId: number }

export async function processNext(context: ProcessContext): Promise<Pass> {
    const { storage } = context
    const { sql } = storage
    const now = Date.now()
    const [row] = sql
        .exec<PendingRow>(
            `SELECT id, thread_id, raw_key, process_attempts, subject, from_name, from_address, to_list, cc_list
             FROM messages WHERE body = 'pending' AND process_at <= ? ORDER BY id LIMIT 1`,
            now
        )
        .toArray()
    if (!row) return { kind: 'idle' }
    if (row.raw_key === null || row.process_attempts >= TRIES) {
        sql.exec("UPDATE messages SET body = 'failed' WHERE id = ?", row.id)
        queueMessageReceived(sql, { messageId: row.id, text: null, now })
        return { kind: 'done', messageId: row.id }
    }
    sql.exec(
        'UPDATE messages SET process_attempts = process_attempts + 1, process_at = ? WHERE id = ?',
        now + (WAITS_MS[row.process_attempts] ?? 0),
        row.id
    )
    await storage.sync()
    try {
        const result = await processMessage(context, row, row.raw_key)
        storage.transactionSync(() => applyResult(sql, row, result))
        return { kind: 'done', messageId: row.id }
    } catch (error) {
        const fromR2 = error instanceof StorageFailure
        if (fromR2) {
            sql.exec(
                'UPDATE messages SET process_attempts = process_attempts - 1, process_at = ? WHERE id = ?',
                Date.now() + MINUTE_MS,
                row.id
            )
        }
        console.error({
            event: 'process_failed',
            messageId: row.id,
            attempt: row.process_attempts + 1,
            fromR2,
            error: String(error),
        })
        return { kind: 'waiting' }
    }
}

export function nextReadAt(sql: SqlStorage) {
    return sql
        .exec<{ at: number | null }>(
            "SELECT MIN(process_at) AS at FROM messages WHERE body = 'pending'"
        )
        .one().at
}
