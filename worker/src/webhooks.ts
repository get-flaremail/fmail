import type * as z from 'zod/mini'
import {
    baseAddress,
    MAX_WEBHOOKS,
    type WebhookEventType,
    type WebhookInput,
    type WebhookPatch,
    type webhookDeliverySchema,
    type webhookEventSchema,
    type webhookSchema,
} from '../shared/contract.ts'
import { isListed } from './addresses.ts'
import { peopleOf } from './rows.ts'

const KEPT_DELIVERIES = 20
const TIMEOUT_MS = 10_000
const ANSWER_CHARS = 300
const TEXT_CHARS = 100_000
const AT_ONCE = 6
export const RETRY_SECONDS: readonly number[] = [60, 300, 1800, 7200, 21_600, 54_000]
const SECRET_PREFIX = 'whsec_'

type WebhookRow = {
    id: number
    url: string
    secret: string
    addresses: string
    include_text: number
    enabled: number
    disabled_reason: string | null
    created_at: number
}

type DeliveryRow = {
    id: string
    webhook_id: number
    type: WebhookEventType
    body: string
    created_at: number
    state: 'pending' | 'delivered' | 'failed'
    attempts: number
    next_attempt_at: number | null
    last_attempt_at: number | null
    last_status: number | null
    last_answer: string | null
}

type Webhook = z.input<typeof webhookSchema>
type Delivery = z.input<typeof webhookDeliverySchema>
type Event = z.input<typeof webhookEventSchema>

function toBase64(bytes: Uint8Array) {
    return btoa(String.fromCharCode(...bytes))
}

function newSecret() {
    return SECRET_PREFIX + toBase64(crypto.getRandomValues(new Uint8Array(32)))
}

function deliveryOf(row: DeliveryRow): Delivery {
    return {
        id: row.id,
        type: row.type,
        createdAt: row.created_at,
        state: row.state,
        attempts: row.attempts,
        nextAttemptAt: row.next_attempt_at,
        lastAttemptAt: row.last_attempt_at,
        lastStatus: row.last_status,
        lastAnswer: row.last_answer,
    }
}

function addressesOf(row: WebhookRow): string[] {
    const parsed: unknown = JSON.parse(row.addresses)
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []
}

function webhookOf(sql: SqlStorage, row: WebhookRow): Webhook {
    const deliveries = sql
        .exec<DeliveryRow>(
            'SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
            row.id,
            KEPT_DELIVERIES
        )
        .toArray()
    return {
        id: String(row.id),
        url: row.url,
        secret: row.secret,
        addresses: addressesOf(row),
        includeText: row.include_text === 1,
        enabled: row.enabled === 1,
        disabledReason: row.disabled_reason,
        createdAt: row.created_at,
        deliveries: deliveries.map(deliveryOf),
    }
}

function webhookRow(sql: SqlStorage, id: number) {
    const [row] = sql.exec<WebhookRow>('SELECT * FROM webhooks WHERE id = ?', id).toArray()
    return row ?? null
}

export function listWebhooks(sql: SqlStorage): Webhook[] {
    return sql
        .exec<WebhookRow>('SELECT * FROM webhooks ORDER BY id')
        .toArray()
        .map((row) => webhookOf(sql, row))
}

export function createWebhook(sql: SqlStorage, input: WebhookInput, now: number) {
    const { count } = sql.exec<{ count: number }>('SELECT COUNT(*) AS count FROM webhooks').one()
    if (count >= MAX_WEBHOOKS) return null
    const { id } = sql
        .exec<{ id: number }>(
            `INSERT INTO webhooks (url, secret, addresses, include_text, enabled, created_at)
             VALUES (?, ?, ?, ?, 1, ?) RETURNING id`,
            input.url,
            newSecret(),
            JSON.stringify(input.addresses.map(baseAddress)),
            input.includeText ? 1 : 0,
            now
        )
        .one()
    const row = webhookRow(sql, id)
    return row ? webhookOf(sql, row) : null
}

export function updateWebhook(sql: SqlStorage, id: number, patch: WebhookPatch, now: number) {
    const row = webhookRow(sql, id)
    if (!row) return null
    sql.exec(
        `UPDATE webhooks SET url = ?, addresses = ?, include_text = ?, enabled = ?, disabled_reason = ?
         WHERE id = ?`,
        patch.url ?? row.url,
        patch.addresses ? JSON.stringify(patch.addresses.map(baseAddress)) : row.addresses,
        patch.includeText === undefined ? row.include_text : Number(patch.includeText),
        patch.enabled === undefined ? row.enabled : Number(patch.enabled),
        patch.enabled === true ? null : row.disabled_reason,
        id
    )
    if (patch.enabled === false) endWaiting(sql, id, 'The webhook was switched off', now)
    const updated = webhookRow(sql, id)
    return updated ? webhookOf(sql, updated) : null
}

export function deleteWebhook(sql: SqlStorage, id: number) {
    sql.exec('DELETE FROM webhook_deliveries WHERE webhook_id = ?', id)
    return sql.exec('DELETE FROM webhooks WHERE id = ?', id).rowsWritten > 0
}

function endWaiting(sql: SqlStorage, webhookId: number, answer: string, now: number) {
    sql.exec(
        `UPDATE webhook_deliveries SET state = 'failed', next_attempt_at = NULL, last_answer = ?,
            last_attempt_at = COALESCE(last_attempt_at, ?)
         WHERE webhook_id = ? AND state = 'pending'`,
        answer,
        now,
        webhookId
    )
}

function prune(sql: SqlStorage, webhookId: number) {
    sql.exec(
        `DELETE FROM webhook_deliveries WHERE webhook_id = ? AND state != 'pending' AND id NOT IN (
            SELECT id FROM webhook_deliveries WHERE webhook_id = ?
            ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
        webhookId,
        webhookId,
        KEPT_DELIVERIES
    )
}

function addDelivery(
    sql: SqlStorage,
    input: { webhookId: number; type: WebhookEventType; event: Event; now: number }
) {
    const due = input.type === 'webhook.test' ? null : input.now
    const id = `msg_${crypto.randomUUID().replaceAll('-', '')}`
    sql.exec(
        `INSERT INTO webhook_deliveries (id, webhook_id, type, body, created_at, state, attempts, next_attempt_at)
         VALUES (?, ?, ?, ?, ?, 'pending', 0, ?)`,
        id,
        input.webhookId,
        input.type,
        JSON.stringify(input.event),
        input.now,
        due
    )
    prune(sql, input.webhookId)
    return id
}

type ReceivedRow = {
    id: number
    thread_id: number
    own_address: string
    from_name: string
    from_address: string
    to_list: string
    cc_list: string
    subject: string
    snippet: string
    date: number
}

export function queueMessageReceived(
    sql: SqlStorage,
    input: { messageId: number; text: string | null; now: number }
) {
    const hooks = sql.exec<WebhookRow>('SELECT * FROM webhooks WHERE enabled = 1').toArray()
    if (hooks.length === 0) return 0
    const [message] = sql
        .exec<ReceivedRow>(
            `SELECT messages.id, messages.thread_id, threads.own_address, messages.from_name,
                messages.from_address, messages.to_list, messages.cc_list, messages.subject,
                messages.snippet, messages.date
             FROM messages JOIN threads ON threads.id = messages.thread_id
             WHERE messages.id = ? AND messages.direction = 'in'`,
            input.messageId
        )
        .toArray()
    if (!message) return 0
    const own = baseAddress(message.own_address)
    if (!isListed(sql, own)) return 0
    const attachments = sql
        .exec<{ filename: string; mime_type: string; size: number; inline: number }>(
            'SELECT filename, mime_type, size, inline FROM attachments WHERE message_id = ? ORDER BY id',
            message.id
        )
        .toArray()
        .map((part) => ({
            filename: part.filename,
            mimeType: part.mime_type,
            size: part.size,
            inline: part.inline === 1,
        }))
    const timestamp = new Date(input.now).toISOString()
    let queued = 0
    for (const hook of hooks) {
        const addresses = addressesOf(hook)
        if (addresses.length > 0 && !addresses.includes(own)) continue
        const text = hook.include_text === 1 && input.text !== null ? input.text : null
        const event: Event = {
            type: 'message.received',
            timestamp,
            data: {
                messageId: String(message.id),
                threadId: String(message.thread_id),
                ownAddress: message.own_address,
                from: { name: message.from_name, address: message.from_address },
                to: peopleOf(message.to_list),
                cc: peopleOf(message.cc_list),
                subject: message.subject,
                snippet: message.snippet,
                date: message.date,
                attachments,
                ...(text === null
                    ? {}
                    : {
                          text: text.slice(0, TEXT_CHARS),
                          textTruncated: text.length > TEXT_CHARS,
                      }),
            },
        }
        addDelivery(sql, { webhookId: hook.id, type: 'message.received', event, now: input.now })
        queued += 1
    }
    return queued
}

async function signature(input: { secret: string; id: string; timestamp: number; body: string }) {
    const secret = Uint8Array.from(atob(input.secret.slice(SECRET_PREFIX.length)), (char) =>
        char.charCodeAt(0)
    )
    const key = await crypto.subtle.importKey(
        'raw',
        secret,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    )
    const signed = await crypto.subtle.sign(
        'HMAC',
        key,
        new TextEncoder().encode(`${input.id}.${input.timestamp}.${input.body}`)
    )
    return `v1,${toBase64(new Uint8Array(signed))}`
}

interface Attempt {
    delivered: boolean
    status: number | null
    answer: string
}

async function post(input: { url: string; secret: string; id: string; body: string; now: number }) {
    const timestamp = Math.floor(input.now / 1000)
    try {
        const response = await fetch(input.url, {
            method: 'POST',
            redirect: 'manual',
            signal: AbortSignal.timeout(TIMEOUT_MS),
            headers: {
                'content-type': 'application/json',
                'user-agent': 'FlareMail-Webhooks/1.0',
                'webhook-id': input.id,
                'webhook-timestamp': String(timestamp),
                'webhook-signature': await signature({ ...input, timestamp }),
            },
            body: input.body,
        })
        const answer = (await response.text()).slice(0, ANSWER_CHARS)
        if (response.status >= 300 && response.status < 400) {
            return {
                delivered: false,
                status: response.status,
                answer: 'Redirects are not followed',
            }
        }
        return { delivered: response.ok, status: response.status, answer }
    } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError'
        return {
            delivered: false,
            status: null,
            answer: timedOut ? 'No answer within 10 seconds' : `No connection: ${String(error)}`,
        } satisfies Attempt
    }
}

function describe(attempt: Attempt) {
    return attempt.status === null ? attempt.answer : `the answer was ${attempt.status}`
}

function record(
    sql: SqlStorage,
    input: { delivery: DeliveryRow; attempt: Attempt; now: number; retrySeconds: readonly number[] }
) {
    const { delivery, attempt, now, retrySeconds } = input
    const attempts = delivery.attempts + 1
    const wait = delivery.type === 'webhook.test' ? undefined : retrySeconds[attempts - 1]
    const state = attempt.delivered ? 'delivered' : wait === undefined ? 'failed' : 'pending'
    sql.exec(
        `UPDATE webhook_deliveries SET state = ?, attempts = ?, next_attempt_at = ?, last_attempt_at = ?,
            last_status = ?, last_answer = ? WHERE id = ?`,
        state,
        attempts,
        state === 'pending' && wait !== undefined ? now + wait * 1000 : null,
        now,
        attempt.status,
        attempt.answer,
        delivery.id
    )
    if (state === 'failed' && delivery.type !== 'webhook.test') {
        sql.exec(
            'UPDATE webhooks SET enabled = 0, disabled_reason = ? WHERE id = ? AND enabled = 1',
            `Switched off after ${attempts} tries of one delivery failed. At the last, ${describe(attempt)}.`,
            delivery.webhook_id
        )
        endWaiting(sql, delivery.webhook_id, 'The webhook was switched off', now)
    }
}

async function attemptDelivery(
    sql: SqlStorage,
    input: { delivery: DeliveryRow; hook: WebhookRow; now: number; retrySeconds: readonly number[] }
) {
    const { delivery, hook } = input
    const attempt = await post({
        url: hook.url,
        secret: hook.secret,
        id: delivery.id,
        body: delivery.body,
        now: input.now,
    })
    const [current] = sql
        .exec<DeliveryRow>('SELECT * FROM webhook_deliveries WHERE id = ?', delivery.id)
        .toArray()
    if (current?.state !== 'pending') return
    record(sql, { delivery: current, attempt, now: Date.now(), retrySeconds: input.retrySeconds })
}

export async function deliverDue(
    sql: SqlStorage,
    input: { now: number; retrySeconds: readonly number[] }
) {
    const due = sql
        .exec<DeliveryRow>(
            `SELECT * FROM webhook_deliveries WHERE state = 'pending' AND next_attempt_at <= ?
             ORDER BY next_attempt_at LIMIT ?`,
            input.now,
            AT_ONCE + 1
        )
        .toArray()
    await Promise.all(
        due.slice(0, AT_ONCE).map((delivery) => {
            const hook = webhookRow(sql, delivery.webhook_id)
            if (!hook?.enabled) {
                endWaiting(sql, delivery.webhook_id, 'The webhook was switched off', input.now)
                return
            }
            return attemptDelivery(sql, { delivery, hook, ...input })
        })
    )
    return due.length > AT_ONCE
}

export function nextDeliveryAt(sql: SqlStorage) {
    const { next } = sql
        .exec<{ next: number | null }>(
            "SELECT MIN(next_attempt_at) AS next FROM webhook_deliveries WHERE state = 'pending'"
        )
        .one()
    return next
}

export async function testWebhook(sql: SqlStorage, input: { id: number; now: number }) {
    const hook = webhookRow(sql, input.id)
    if (!hook) return null
    const event: Event = {
        type: 'webhook.test',
        timestamp: new Date(input.now).toISOString(),
        data: { webhookId: String(hook.id) },
    }
    const id = addDelivery(sql, { webhookId: hook.id, type: 'webhook.test', event, now: input.now })
    const [delivery] = sql
        .exec<DeliveryRow>('SELECT * FROM webhook_deliveries WHERE id = ?', id)
        .toArray()
    if (!delivery) return null
    await attemptDelivery(sql, { delivery, hook, now: input.now, retrySeconds: [] })
    const [done] = sql
        .exec<DeliveryRow>('SELECT * FROM webhook_deliveries WHERE id = ?', id)
        .toArray()
    return done ? deliveryOf(done) : null
}

export function retrySchedule(setting: string | undefined) {
    const seconds = (setting ?? '').split(',').map(Number)
    return setting && seconds.every((value) => Number.isFinite(value) && value > 0)
        ? seconds
        : RETRY_SECONDS
}
