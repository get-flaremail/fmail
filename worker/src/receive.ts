import { baseAddress } from '../shared/contract.ts'
import { addToCounter, queueDeletions } from './db.ts'
import {
    decodeSubject,
    isAutomatedSender,
    mergeParticipants,
    messageIdsIn,
    messageKey,
    normalizeAddress,
    normalizeMessageId,
    parsePeople,
    peopleText,
} from './mime.ts'
import { participantsOf, peopleOf } from './rows.ts'

export interface Ingest {
    dedupeKey: string
    rawKey: string
    size: number
    envelopeFrom: string
    envelopeTo: string
    messageId: string | null
    inReplyTo: string | null
    references: string | null
    subject: string | null
    from: string | null
    to: string | null
    cc: string | null
    replyTo: string | null
    listUnsubscribe: string | null
}

export function threadForReferences(
    sql: SqlStorage,
    messageIds: readonly string[],
    ownAddress: string
) {
    if (messageIds.length === 0) return null
    const keys = JSON.stringify(messageIds.map((id) => messageKey(id, ownAddress)))
    const [row] = sql
        .exec<{ thread_id: number }>(
            `SELECT thread_id FROM messages
             WHERE dedupe_key IN (SELECT value FROM json_each(?))
             ORDER BY date DESC LIMIT 1`,
            keys
        )
        .toArray()
    return row?.thread_id ?? null
}

type Stored = {
    id: number
    thread_id: number
    direction: 'in' | 'out'
    raw_key: string | null
    to_list: string
    cc_list: string
    bcc_list: string
}

function wentTo(message: Stored, envelopeTo: string) {
    const address = normalizeAddress(envelopeTo)
    return [message.to_list, message.cc_list, message.bcc_list]
        .flatMap(peopleOf)
        .some((person) => normalizeAddress(person.address) === address)
}

function receiveAgain(sql: SqlStorage, input: Ingest, existing: Stored) {
    const copy = existing.direction === 'out' && wentTo(existing, input.envelopeTo)
    if (copy) {
        sql.exec(
            "UPDATE threads SET mailbox = 'inbox', trashed_at = NULL WHERE id = ?",
            existing.thread_id
        )
    }
    if (existing.raw_key === input.rawKey) return
    if (!copy || existing.raw_key !== null) {
        queueDeletions(sql, [input.rawKey])
        return
    }
    sql.exec(
        'UPDATE messages SET raw_key = ?, stored_bytes = stored_bytes + ? WHERE id = ?',
        input.rawKey,
        input.size,
        existing.id
    )
    addToCounter(sql, 'r2_bytes', input.size)
}

export function alreadyReceived(sql: SqlStorage, dedupeKey: string) {
    return sql.exec('SELECT 1 FROM messages WHERE dedupe_key = ?', dedupeKey).toArray().length > 0
}

export function receive(sql: SqlStorage, input: Ingest, now: number) {
    const [existing] = sql
        .exec<Stored>(
            `SELECT id, thread_id, direction, raw_key, to_list, cc_list, bcc_list FROM messages
             WHERE dedupe_key = ?`,
            input.dedupeKey
        )
        .toArray()
    if (existing) {
        receiveAgain(sql, input, existing)
        return false
    }

    const from = parsePeople(input.from)[0] ?? { name: '', address: input.envelopeFrom }
    const to = parsePeople(input.to)
    const cc = parsePeople(input.cc)
    const replyTo = parsePeople(input.replyTo)
    const subject = decodeSubject(input.subject)
    const ownAddress = baseAddress(input.envelopeTo)
    const references = [...messageIdsIn(input.references), ...messageIdsIn(input.inReplyTo)]
    const sender = { name: from.name, address: from.address, me: false }

    const existingThread = threadForReferences(sql, references, ownAddress)
    let threadId: number
    if (existingThread === null) {
        threadId = sql
            .exec<{ id: number }>(
                `INSERT INTO threads (mailbox, subject, latest_at, message_count, unread_count, participants, own_address)
                 VALUES ('inbox', ?, ?, 1, 1, ?, ?) RETURNING id`,
                subject,
                now,
                JSON.stringify([sender]),
                ownAddress
            )
            .one().id
    } else {
        threadId = existingThread
        const { participants } = sql
            .exec<{ participants: string }>(
                'SELECT participants FROM threads WHERE id = ?',
                threadId
            )
            .one()
        sql.exec(
            `UPDATE threads SET mailbox = 'inbox', trashed_at = NULL, latest_at = MAX(latest_at, ?),
                message_count = message_count + 1, unread_count = unread_count + 1, participants = ?
             WHERE id = ?`,
            now,
            JSON.stringify(mergeParticipants(participantsOf(participants), sender)),
            threadId
        )
    }

    const messageId = sql
        .exec<{ id: number }>(
            `INSERT INTO messages (thread_id, direction, dedupe_key, message_id, in_reply_to, refs,
                from_name, from_address, to_list, cc_list, bcc_list, reply_to_list, envelope_to, subject,
                date, size, read, list_unsubscribe, raw_key, body, stored_bytes)
             VALUES (?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, 0, ?, ?, 'pending', ?)
             RETURNING id`,
            threadId,
            input.dedupeKey,
            normalizeMessageId(input.messageId),
            normalizeMessageId(input.inReplyTo),
            input.references,
            from.name,
            from.address,
            JSON.stringify(to),
            JSON.stringify(cc),
            JSON.stringify(replyTo),
            normalizeAddress(input.envelopeTo),
            subject,
            now,
            input.size,
            input.listUnsubscribe,
            input.rawKey,
            input.size
        )
        .one().id

    sql.exec(
        "INSERT INTO messages_fts (rowid, subject, people, body) VALUES (?, ?, ?, '')",
        messageId,
        subject,
        peopleText([from, ...to, ...cc])
    )
    sql.exec(
        'INSERT INTO people_fts (rowid, sender, recipients) VALUES (?, ?, ?)',
        messageId,
        peopleText([from]),
        peopleText([...to, ...cc])
    )
    if (!isAutomatedSender(from.address)) {
        sql.exec(
            `INSERT INTO contacts (own_address, address, name, last_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(own_address, address) DO UPDATE SET
                name = CASE WHEN excluded.name != '' THEN excluded.name ELSE contacts.name END,
                last_at = excluded.last_at`,
            ownAddress,
            normalizeAddress(from.address),
            from.name,
            now
        )
    }
    sql.exec('DELETE FROM deletions WHERE r2_key = ?', input.rawKey)
    addToCounter(sql, 'r2_bytes', input.size)
    return true
}
