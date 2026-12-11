const STALE_SEND_MS = 2 * 60 * 1000

export type SendState =
    | { kind: 'none' }
    | { kind: 'sending' }
    | { kind: 'sent'; messageId: number; threadId: number }

export function sendState(sql: SqlStorage, key: string, now: number): SendState {
    const [entry] = sql
        .exec<{
            status: 'sending' | 'sent'
            message_id: number | null
            thread_id: number | null
            updated_at: number
        }>(
            'SELECT status, message_id, thread_id, updated_at FROM outbox WHERE idempotency_key = ?',
            key
        )
        .toArray()
    if (entry?.status === 'sent' && entry.message_id !== null && entry.thread_id !== null) {
        return { kind: 'sent', messageId: entry.message_id, threadId: entry.thread_id }
    }
    if (entry?.status === 'sending' && now - entry.updated_at < STALE_SEND_MS) {
        return { kind: 'sending' }
    }
    return { kind: 'none' }
}
