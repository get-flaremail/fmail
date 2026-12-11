import * as z from 'zod/mini'
import {
    type attachmentSchema,
    authResultsSchema,
    type messageSchema,
    participantSchema,
    storedPersonSchema,
    type threadSummarySchema,
} from '../shared/contract.ts'

export type ThreadRow = {
    id: number
    mailbox: 'inbox' | 'archive' | 'trash'
    subject: string
    snippet: string
    latest_at: number
    message_count: number
    unread_count: number
    starred: number
    has_attachments: number
    participants: string
    own_address: string
    sent_to: string | null
}

export const THREAD_COLUMNS = `id, mailbox, subject, snippet, latest_at, message_count, unread_count, starred,
    has_attachments, participants, own_address,
    (SELECT to_list FROM messages WHERE messages.thread_id = threads.id AND direction = 'out'
     ORDER BY date DESC LIMIT 1) AS sent_to`

export type MessageRow = {
    id: number
    thread_id: number
    direction: 'in' | 'out'
    message_id: string | null
    from_name: string
    from_address: string
    to_list: string
    cc_list: string
    bcc_list: string
    reply_to_list: string
    subject: string
    snippet: string
    date: number
    size: number
    read: number
    auth: string | null
    list_unsubscribe: string | null
    body: 'pending' | 'html' | 'text' | 'failed'
}

export const MESSAGE_COLUMNS =
    'id, thread_id, direction, message_id, from_name, from_address, to_list, cc_list, bcc_list, reply_to_list, subject, snippet, date, size, read, auth, list_unsubscribe, body'

export type AttachmentRow = {
    id: number
    message_id: number
    filename: string
    mime_type: string
    size: number
    inline: number
    r2_key: string
}

const participantsSchema = z.array(participantSchema)
const peopleSchema = z.array(storedPersonSchema)

export function participantsOf(json: string) {
    return participantsSchema.parse(JSON.parse(json))
}

export function peopleOf(json: string) {
    return peopleSchema.parse(JSON.parse(json))
}

export function threadSummary(
    row: ThreadRow,
    labels: readonly string[]
): z.input<typeof threadSummarySchema> {
    return {
        id: String(row.id),
        mailbox: row.mailbox,
        subject: row.subject,
        snippet: row.snippet,
        latestAt: row.latest_at,
        messageCount: row.message_count,
        unreadCount: row.unread_count,
        starred: row.starred === 1,
        hasAttachments: row.has_attachments === 1,
        participants: participantsOf(row.participants),
        sentTo: row.sent_to ? peopleOf(row.sent_to) : [],
        ownAddress: row.own_address,
        labels: [...labels],
    }
}

export function messageDetail(
    row: MessageRow,
    attachments: z.input<typeof attachmentSchema>[]
): z.input<typeof messageSchema> {
    return {
        id: String(row.id),
        threadId: String(row.thread_id),
        direction: row.direction,
        from: { name: row.from_name, address: row.from_address },
        to: peopleOf(row.to_list),
        cc: peopleOf(row.cc_list),
        bcc: peopleOf(row.bcc_list),
        replyTo: peopleOf(row.reply_to_list),
        subject: row.subject,
        snippet: row.snippet,
        date: row.date,
        read: row.read === 1,
        size: row.size,
        auth: row.auth === null ? null : authResultsSchema.parse(JSON.parse(row.auth)),
        listUnsubscribe: row.list_unsubscribe,
        body: row.body,
        attachments,
        rfcMessageId: row.message_id,
    }
}
