import type * as z from 'zod/mini'
import type { mailboxSchema, storageOverviewSchema } from '../shared/contract.ts'
import { inScope, type Scope } from './people.ts'
import { participantsOf } from './rows.ts'
import { deleteThreads } from './threads.ts'

const LARGEST = 20
const EMPTY_BATCH = 200

export function storageOverview(sql: SqlStorage): z.input<typeof storageOverviewSchema> {
    const conversations = sql
        .exec<{
            id: number
            mailbox: z.infer<typeof mailboxSchema>
            subject: string
            latest_at: number
            participants: string
            bytes: number
        }>(
            `SELECT threads.id, threads.mailbox, threads.subject, threads.latest_at, threads.participants,
                    SUM(messages.stored_bytes) AS bytes
             FROM threads JOIN messages ON messages.thread_id = threads.id
             GROUP BY threads.id ORDER BY bytes DESC LIMIT ?`,
            LARGEST
        )
        .toArray()
    const attachments = sql
        .exec<{
            id: number
            thread_id: number
            filename: string
            mime_type: string
            size: number
            subject: string
            date: number
        }>(
            `SELECT attachments.id, messages.thread_id, attachments.filename, attachments.mime_type,
                    attachments.size, messages.subject, messages.date
             FROM attachments JOIN messages ON messages.id = attachments.message_id
             WHERE attachments.inline = 0 ORDER BY attachments.size DESC LIMIT ?`,
            LARGEST
        )
        .toArray()
    const trash = sql
        .exec<{ threads: number; bytes: number }>(
            `SELECT COUNT(DISTINCT threads.id) AS threads, COALESCE(SUM(messages.stored_bytes), 0) AS bytes
             FROM threads JOIN messages ON messages.thread_id = threads.id
             WHERE threads.mailbox = 'trash'`
        )
        .one()
    return {
        conversations: conversations.map((row) => ({
            id: String(row.id),
            mailbox: row.mailbox,
            subject: row.subject,
            latestAt: row.latest_at,
            participants: participantsOf(row.participants),
            bytes: row.bytes,
        })),
        attachments: attachments.map((row) => ({
            id: String(row.id),
            threadId: String(row.thread_id),
            filename: row.filename,
            mimeType: row.mime_type,
            bytes: row.size,
            subject: row.subject,
            date: row.date,
        })),
        trash,
    }
}

export function emptyTrash(storage: DurableObjectStorage, scope: Scope) {
    const scoped = inScope(scope)
    let deleted = 0
    while (true) {
        const ids = storage.sql
            .exec<{ id: number }>(
                `SELECT id FROM threads WHERE mailbox = 'trash' AND ${scoped.clause} LIMIT ?`,
                ...scoped.args,
                EMPTY_BATCH
            )
            .toArray()
            .map((row) => row.id)
        if (ids.length === 0) return deleted
        storage.transactionSync(() => deleteThreads(storage.sql, ids))
        deleted += ids.length
    }
}

const ERASE_BUDGET_MS = 15_000
const LIST_LIMIT = 1000

export async function eraseFiles(sql: SqlStorage, blobs: R2Bucket, now: () => number) {
    sql.exec('DELETE FROM writes')
    const deadline = now() + ERASE_BUDGET_MS
    let deleted = 0
    while (now() < deadline) {
        const page = await blobs.list({ limit: LIST_LIMIT })
        if (page.objects.length === 0) return { deleted, done: true }
        await blobs.delete(page.objects.map((object) => object.key))
        deleted += page.objects.length
    }
    return { deleted, done: false }
}
