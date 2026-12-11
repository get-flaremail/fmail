import type * as z from 'zod/mini'
import {
    type ApiErrorCode,
    baseAddress,
    estimatedMessageBytes,
    MAX_MESSAGE_BYTES,
    type Person,
    type SendRequest,
    type sendResultSchema,
} from '../shared/contract.ts'
import { addToCounter, jsonIds, MAX_ROW_TEXT_BYTES } from './db.ts'
import { canOpenUpload, draftRev } from './drafts.ts'
import { cleanHtml, textToHtml } from './html.ts'
import {
    mergeParticipants,
    messageIdsIn,
    messageKey,
    normalizeAddress,
    peopleText,
    searchTextOf,
    snippetOf,
    threadingHeaders,
} from './mime.ts'
import { sendState } from './outbox.ts'
import { hasAddress, inScope, type Scope, type Viewer } from './people.ts'
import { threadForReferences } from './receive.ts'
import { type AttachmentRow, participantsOf } from './rows.ts'
import { signedFilePath, signedProxyPath } from './signing.ts'
import { queueWrite, writeQueued } from './writes.ts'

const encoder = new TextEncoder()
// The local runtime refuses a recipient that its binding does not allow with this message, and
// no code. Cloudflare's own refusals carry a code.
const LOCAL_REFUSAL = /^email to \S+ not allowed$/u

export interface SendDeps {
    storage: DurableObjectStorage
    blobs: R2Bucket
    email: SendEmail
    signingKey: string
    wake: () => Promise<void>
}

type SendResult = z.input<typeof sendResultSchema>
type FailureStatus = 403 | 404 | 409 | 413 | 422 | 429 | 502
type SendInput = { request: SendRequest; now: number; sender: Pick<Viewer, 'userId' | 'scope'> }

export type SendOutcome =
    | { kind: 'sent'; result: SendResult }
    | {
          kind: 'failed'
          status: FailureStatus
          code: ApiErrorCode
          message: string
          cloudflareCode?: string
          recipients?: string[]
      }

interface Parent {
    id: number
    threadId: number
    ownAddress: string
    messageId: string | null
    refs: string | null
}

interface OutgoingFile {
    uploadId: string
    filename: string
    mimeType: string
    content: ArrayBuffer
    inline: boolean
}

const CLOUDFLARE_ERRORS: Record<string, { code: ApiErrorCode; status: FailureStatus }> = {
    E_RECIPIENT_PLAN_RESTRICTED: { code: 'recipient_not_verified', status: 422 },
    E_RECIPIENT_NOT_ALLOWED: { code: 'recipient_not_verified', status: 422 },
    E_RECIPIENT_SUPPRESSED: { code: 'recipient_suppressed', status: 422 },
    E_TOO_MANY_RECIPIENTS: { code: 'too_many_recipients', status: 422 },
    E_TOO_MANY_ATTACHMENTS: { code: 'too_many_attachments', status: 422 },
    E_CONTENT_TOO_LARGE: { code: 'message_too_large', status: 413 },
    E_SENDER_NOT_VERIFIED: { code: 'sender_not_ready', status: 422 },
    E_SENDER_DOMAIN_NOT_AVAILABLE: { code: 'sender_not_ready', status: 422 },
    E_SENDER_DOMAIN_NOT_CONFIGURED: { code: 'sender_not_ready', status: 422 },
    E_EMAIL_SENDING_NOT_READY: { code: 'sender_not_ready', status: 422 },
    E_ACCOUNT_SUSPENDED: { code: 'sending_paused', status: 422 },
    E_DAILY_LIMIT_EXCEEDED: { code: 'daily_limit', status: 429 },
    E_RATE_LIMIT_EXCEEDED: { code: 'rate_limited', status: 429 },
}

type SendFailure = Extract<SendOutcome, { kind: 'failed' }>

function failed(status: FailureStatus, code: ApiErrorCode, message: string): SendFailure {
    return { kind: 'failed', status, code, message }
}

function cloudflareFailure(error: unknown): SendOutcome {
    const message = error instanceof Error ? error.message : String(error)
    const cloudflareCode =
        error instanceof Error && 'code' in error && typeof error.code === 'string'
            ? error.code
            : undefined
    const mapped =
        cloudflareCode === undefined
            ? LOCAL_REFUSAL.test(message)
                ? CLOUDFLARE_ERRORS.E_RECIPIENT_NOT_ALLOWED
                : undefined
            : CLOUDFLARE_ERRORS[cloudflareCode]
    return {
        kind: 'failed',
        ...(mapped ?? { code: 'send_failed', status: 502 }),
        message,
        ...(cloudflareCode === undefined ? {} : { cloudflareCode }),
    }
}

function claim(sql: SqlStorage, input: SendInput): SendOutcome | null {
    const { request, now, sender } = input
    const key = request.idempotencyKey
    const state = sendState(sql, key, now)
    if (state.kind === 'sent') {
        return {
            kind: 'sent',
            result: { messageId: String(state.messageId), threadId: String(state.threadId) },
        }
    }
    if (state.kind === 'sending') {
        return failed(409, 'send_in_progress', 'This message is already being sent')
    }
    if (request.draftRev !== undefined && draftRev(sql, sender, key) !== request.draftRev) {
        return failed(409, 'draft_changed', 'This draft changed on another device')
    }
    sql.exec(
        `INSERT INTO outbox (idempotency_key, status, updated_at) VALUES (?, 'sending', ?)
         ON CONFLICT(idempotency_key) DO UPDATE SET status = 'sending', updated_at = excluded.updated_at`,
        key,
        now
    )
    return null
}

function release(sql: SqlStorage, key: string) {
    sql.exec("DELETE FROM outbox WHERE idempotency_key = ? AND status = 'sending'", key)
}

function parentOf(sql: SqlStorage, messageId: number, scope: Scope): Parent | null {
    const scoped = inScope(scope)
    const [row] = sql
        .exec<{
            id: number
            thread_id: number
            own_address: string
            message_id: string | null
            refs: string | null
        }>(
            `SELECT messages.id, messages.thread_id, threads.own_address, messages.message_id, messages.refs
             FROM messages JOIN threads ON threads.id = messages.thread_id
             WHERE messages.id = ? AND ${scoped.clause}`,
            messageId,
            ...scoped.args
        )
        .toArray()
    return row
        ? {
              id: row.id,
              threadId: row.thread_id,
              ownAddress: row.own_address,
              messageId: row.message_id,
              refs: row.refs,
          }
        : null
}

function threadOfReply(sql: SqlStorage, parent: Parent | null, ownAddress: string) {
    if (parent === null) return null
    if (parent.ownAddress === ownAddress) return parent.threadId
    const references = [...messageIdsIn(parent.refs), ...messageIdsIn(parent.messageId)]
    return threadForReferences(sql, references, ownAddress)
}

async function gatherFiles(
    deps: SendDeps,
    input: SendInput,
    parent: Parent | null
): Promise<OutgoingFile[] | SendFailure> {
    const { request, now, sender } = input
    const { sql } = deps.storage
    const files: OutgoingFile[] = []
    for (const upload of request.uploads) {
        const object = canOpenUpload(sql, sender, upload.id)
            ? await deps.blobs.get(`upload/${upload.id}`)
            : null
        if (!object) {
            return failed(422, 'upload_missing', 'An attachment was not uploaded, or it expired')
        }
        files.push({
            uploadId: upload.id,
            filename: upload.filename,
            mimeType: upload.mimeType,
            content: await object.arrayBuffer(),
            inline: upload.inline === true,
        })
    }
    if (request.context.kind !== 'forward' || parent === null) return files
    const { attachmentIds } = request.context
    const originals = sql
        .exec<AttachmentRow>(
            `SELECT id, message_id, filename, mime_type, size, inline, r2_key FROM attachments
             WHERE message_id = ? AND id IN (SELECT value FROM json_each(?))`,
            parent.id,
            jsonIds(attachmentIds)
        )
        .toArray()
    const lost = failed(422, 'upload_missing', 'A file of the forwarded message is missing')
    if (originals.length !== new Set(attachmentIds).size) return lost
    for (const original of originals) {
        const object = await deps.blobs.get(original.r2_key)
        if (!object) return lost
        const uploadId = crypto.randomUUID()
        const content = await object.arrayBuffer()
        await deps.blobs.put(`upload/${uploadId}`, content, {
            httpMetadata: { contentType: original.mime_type },
        })
        sql.exec(
            'INSERT INTO uploads (id, size, created_at) VALUES (?, ?, ?)',
            uploadId,
            content.byteLength,
            now
        )
        addToCounter(sql, 'r2_bytes', content.byteLength)
        files.push({
            uploadId,
            filename: original.filename,
            mimeType: original.mime_type,
            content,
            inline: false,
        })
    }
    return files
}

function estimatedSize(request: SendRequest, files: readonly OutgoingFile[]) {
    return estimatedMessageBytes(
        encoder.encode(request.text).length + encoder.encode(request.html ?? '').length,
        files.map((file) => file.content.byteLength)
    )
}

function recipientsOf(request: SendRequest) {
    return [
        ...new Set(
            [...request.to, ...request.cc, ...request.bcc].map((person) =>
                normalizeAddress(person.address)
            )
        ),
    ]
}

async function outgoingHtml(html: string, files: readonly OutgoingFile[]) {
    const inline = new Set(files.filter((file) => file.inline).map((file) => file.uploadId))
    const cleaned = await cleanHtml(html, {
        inline: (contentId) => (inline.has(contentId) ? `cid:${contentId}` : undefined),
        remote: async (url) => url,
    })
    return `<!doctype html><html><head><meta charset="utf-8"></head><body>${cleaned}</body></html>`
}

async function storedHtml(signingKey: string, html: string, files: readonly OutgoingFile[]) {
    const links = new Map<string, string>()
    for (const file of files) {
        if (file.inline) {
            links.set(file.uploadId, await signedFilePath(signingKey, `upload/${file.uploadId}`))
        }
    }
    return cleanHtml(html, {
        inline: (contentId) => links.get(contentId),
        remote: (url) => signedProxyPath(signingKey, url),
    })
}

type StoredBody = { extension: 'txt' | 'html'; content: string; contentType: string }

async function storedBody(
    signingKey: string,
    request: SendRequest,
    files: readonly OutgoingFile[]
): Promise<StoredBody> {
    return request.html === undefined
        ? { extension: 'txt', content: request.text, contentType: 'text/plain; charset=utf-8' }
        : {
              extension: 'html',
              content: await storedHtml(signingKey, request.html, files),
              contentType: 'text/html; charset=utf-8',
          }
}

function refusedRecipients(sql: SqlStorage, request: SendRequest, message: string) {
    const all = recipientsOf(request)
    const lower = message.toLowerCase()
    const named = all.filter((address) => lower.includes(address))
    if (named.length > 0) return named
    const delivered = new Set(
        sql
            .exec<{ address: string }>(
                `SELECT address FROM recipient_checks WHERE own_address = ? AND state = 'delivered'
                 AND address IN (SELECT value FROM json_each(?))`,
                baseAddress(request.from.address),
                JSON.stringify(all)
            )
            .toArray()
            .map((row) => row.address)
    )
    const unknown = all.filter((address) => !delivered.has(address))
    return unknown.length > 0 ? unknown : all
}

function recordRecipients(
    sql: SqlStorage,
    input: {
        ownAddress: string
        addresses: readonly string[]
        state: 'refused' | 'delivered'
        now: number
    }
) {
    for (const address of input.addresses) {
        sql.exec(
            `INSERT INTO recipient_checks (own_address, address, state, checked_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(own_address, address) DO UPDATE SET state = excluded.state,
                checked_at = excluded.checked_at`,
            input.ownAddress,
            address,
            input.state,
            input.now
        )
    }
}

function addressOf(person: Person): string | EmailAddress {
    return person.name ? { name: person.name, email: person.address } : person.address
}

function destinations(request: SendRequest): EmailDestinations | null {
    const optional = {
        ...(request.cc.length > 0 ? { cc: request.cc.map(addressOf) } : {}),
        ...(request.bcc.length > 0 ? { bcc: request.bcc.map(addressOf) } : {}),
    }
    if (request.to.length > 0) return { ...optional, to: request.to.map(addressOf) }
    if (optional.cc) return { ...optional, cc: optional.cc }
    if (optional.bcc) return { ...optional, bcc: optional.bcc }
    return null
}

function storeSent(
    sql: SqlStorage,
    input: {
        request: SendRequest
        parent: Parent | null
        files: readonly OutgoingFile[]
        rfcMessageId: string
        headers: { 'In-Reply-To': string; References: string } | null
        now: number
    }
): SendResult {
    const { request, parent, files, rfcMessageId, headers, now } = input
    const ownAddress = baseAddress(request.from.address)
    const dedupeKey = messageKey(rfcMessageId, ownAddress)
    const snippet = snippetOf(request.text)
    const attached = files.filter((file) => !file.inline)
    const hasFiles = attached.length > 0 ? 1 : 0
    const me = { name: request.from.name, address: request.from.address, me: true }

    const [delivered] = sql
        .exec<{ id: number; thread_id: number }>(
            'SELECT id, thread_id FROM messages WHERE dedupe_key = ?',
            dedupeKey
        )
        .toArray()
    if (delivered) {
        sql.exec(
            "UPDATE messages SET direction = 'out', read = 1, bcc_list = ? WHERE id = ?",
            JSON.stringify(request.bcc),
            delivered.id
        )
        sql.exec(
            `UPDATE threads SET last_sent_at = ?,
                unread_count = (SELECT COUNT(*) FROM messages WHERE thread_id = threads.id AND read = 0)
             WHERE id = ?`,
            now,
            delivered.thread_id
        )
        return { messageId: String(delivered.id), threadId: String(delivered.thread_id) }
    }

    const replyThread = threadOfReply(sql, parent, ownAddress)
    const [existingThread] =
        replyThread === null
            ? []
            : sql
                  .exec<{ id: number; participants: string }>(
                      'SELECT id, participants FROM threads WHERE id = ?',
                      replyThread
                  )
                  .toArray()
    let threadId: number
    if (existingThread) {
        threadId = existingThread.id
        sql.exec(
            `UPDATE threads SET latest_at = MAX(latest_at, ?), last_sent_at = ?, message_count = message_count + 1,
                snippet = ?, has_attachments = MAX(has_attachments, ?), participants = ?
             WHERE id = ?`,
            now,
            now,
            snippet,
            hasFiles,
            JSON.stringify(mergeParticipants(participantsOf(existingThread.participants), me)),
            threadId
        )
    } else {
        threadId = sql
            .exec<{ id: number }>(
                `INSERT INTO threads (mailbox, subject, snippet, latest_at, last_sent_at, message_count,
                    unread_count, has_attachments, participants, own_address)
                 VALUES ('archive', ?, ?, ?, ?, 1, 0, ?, ?, ?) RETURNING id`,
                request.subject,
                snippet,
                now,
                now,
                hasFiles,
                JSON.stringify([me]),
                ownAddress
            )
            .one().id
    }

    const bodyBytes = encoder.encode(request.html ?? request.text).length
    const fileBytes = files.reduce((sum, file) => sum + file.content.byteLength, 0)
    const messageId = sql
        .exec<{ id: number }>(
            `INSERT INTO messages (thread_id, direction, dedupe_key, message_id, in_reply_to, refs,
                from_name, from_address, to_list, cc_list, bcc_list, reply_to_list, envelope_to, subject,
                snippet, date, size, read, body, stored_bytes)
             VALUES (?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, 1, ?, ?) RETURNING id`,
            threadId,
            dedupeKey,
            rfcMessageId,
            headers?.['In-Reply-To'] ?? null,
            headers?.References ?? null,
            request.from.name,
            request.from.address,
            JSON.stringify(request.to),
            JSON.stringify(request.cc),
            JSON.stringify(request.bcc),
            normalizeAddress(request.from.address),
            request.subject,
            snippet,
            now,
            bodyBytes + fileBytes,
            request.html === undefined ? 'text' : 'html',
            bodyBytes + fileBytes
        )
        .one().id

    for (const file of files) {
        sql.exec(
            `INSERT INTO attachments (message_id, filename, mime_type, size, content_id, inline, r2_key)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            messageId,
            file.filename,
            file.mimeType,
            file.content.byteLength,
            file.inline ? file.uploadId : null,
            file.inline ? 1 : 0,
            `upload/${file.uploadId}`
        )
    }
    sql.exec(
        'DELETE FROM uploads WHERE id IN (SELECT value FROM json_each(?))',
        JSON.stringify(files.map((file) => file.uploadId))
    )
    const recipients = [...request.to, ...request.cc, ...request.bcc]
    sql.exec(
        'INSERT INTO people_fts (rowid, sender, recipients) VALUES (?, ?, ?)',
        messageId,
        peopleText([request.from]),
        peopleText(recipients)
    )
    sql.exec(
        'INSERT INTO messages_fts (rowid, subject, people, body) VALUES (?, ?, ?, ?)',
        messageId,
        request.subject,
        peopleText([request.from, ...recipients]),
        [searchTextOf(request.text), ...attached.map((file) => file.filename)].join(' ')
    )
    for (const recipient of recipients) {
        sql.exec(
            `INSERT INTO contacts (own_address, address, name, sent_count, last_at) VALUES (?, ?, ?, 1, ?)
             ON CONFLICT(own_address, address) DO UPDATE SET
                name = CASE WHEN excluded.name != '' THEN excluded.name ELSE contacts.name END,
                sent_count = contacts.sent_count + 1, last_at = excluded.last_at`,
            ownAddress,
            normalizeAddress(recipient.address),
            recipient.name,
            now
        )
    }
    recordRecipients(sql, { ownAddress, addresses: recipientsOf(request), state: 'delivered', now })
    addToCounter(sql, 'r2_bytes', bodyBytes)
    return { messageId: String(messageId), threadId: String(threadId) }
}

type Prepared = {
    parent: Parent | null
    files: OutgoingFile[]
    target: EmailDestinations
    headers: { 'In-Reply-To': string; References: string } | null
    body: StoredBody
}

async function prepare(deps: SendDeps, input: SendInput): Promise<Prepared | SendOutcome> {
    const { request, sender } = input
    const { sql } = deps.storage
    if (!hasAddress(sender.scope, request.from.address)) {
        return failed(403, 'forbidden', 'You cannot send from this address')
    }
    const parent =
        request.context.kind === 'new'
            ? null
            : parentOf(sql, Number(request.context.messageId), sender.scope)
    if (request.context.kind !== 'new' && parent === null) {
        return failed(404, 'not_found', 'The original message no longer exists')
    }
    const files = await gatherFiles(deps, input, parent)
    if (!Array.isArray(files)) return files
    if (estimatedSize(request, files) > MAX_MESSAGE_BYTES) {
        return failed(
            413,
            'message_too_large',
            'The message and its attachments are larger than 25 MB'
        )
    }
    const target = destinations(request)
    if (target === null) return failed(422, 'too_many_recipients', 'Add at least one recipient')
    const body = await storedBody(deps.signingKey, request, files)
    if (encoder.encode(body.content).length > MAX_ROW_TEXT_BYTES) {
        return failed(
            413,
            'message_too_large',
            'The text of the message is longer than the mailbox can keep, about 1.9 MB'
        )
    }
    const headers = parent === null ? null : threadingHeaders(parent)
    return { parent, files, target, headers, body }
}

export async function sendMail(deps: SendDeps, input: SendInput): Promise<SendOutcome> {
    const { request, now } = input
    const { sql } = deps.storage
    const key = request.idempotencyKey
    const settled = claim(sql, input)
    if (settled) return settled

    let prepared: Prepared
    let rfcMessageId: string
    try {
        const preparation = await prepare(deps, input)
        if ('kind' in preparation) {
            release(sql, key)
            return preparation
        }
        prepared = preparation
        const { files, headers, target } = prepared
        const sent = await deps.email.send({
            ...target,
            from: addressOf(request.from),
            subject: request.subject,
            text: request.text,
            html:
                request.html === undefined
                    ? textToHtml(request.text)
                    : await outgoingHtml(request.html, files),
            ...(headers === null ? {} : { headers }),
            ...(files.length === 0
                ? {}
                : {
                      attachments: files.map((file): EmailAttachment => {
                          const part = {
                              filename: file.filename,
                              type: file.mimeType,
                              content: file.content,
                          }
                          return file.inline
                              ? { ...part, disposition: 'inline', contentId: file.uploadId }
                              : { ...part, disposition: 'attachment' }
                      }),
                  }),
        })
        rfcMessageId = sent.messageId
    } catch (error) {
        release(sql, key)
        const failure = cloudflareFailure(error)
        if (failure.kind !== 'failed' || failure.code !== 'recipient_not_verified') return failure
        const recipients = refusedRecipients(sql, request, failure.message)
        deps.storage.transactionSync(() =>
            recordRecipients(sql, {
                ownAddress: baseAddress(request.from.address),
                addresses: recipients,
                state: 'refused',
                now,
            })
        )
        return { ...failure, recipients }
    }

    const { result, text } = deps.storage.transactionSync(() => {
        const stored = storeSent(sql, { request, ...prepared, rfcMessageId, now })
        sql.exec(
            "UPDATE outbox SET status = 'sent', message_id = ?, thread_id = ?, updated_at = ? WHERE idempotency_key = ?",
            Number(stored.messageId),
            Number(stored.threadId),
            now,
            key
        )
        const { extension, content, contentType } = prepared.body
        const queued = { key: `body/${stored.messageId}.${extension}`, content, contentType }
        queueWrite(sql, queued)
        return { result: stored, text: queued }
    })
    try {
        await writeQueued(sql, deps.blobs, text)
    } catch (error) {
        console.error({
            event: 'sent_body_not_stored',
            messageId: result.messageId,
            error: String(error),
        })
        await deps.wake()
    }
    return { kind: 'sent', result }
}
