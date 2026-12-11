import { createHmac, timingSafeEqual } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import type * as z from 'zod/mini'
import {
    codeResultSchema,
    enrollResultSchema,
    sessionResultSchema,
    userSchema,
    webhookDeliverySchema,
    webhookEventSchema,
    webhookListSchema,
    webhookSchema,
} from '../shared/contract.ts'
import { startWorker } from './local-worker.mts'
import { type Answer, addAddresses, bearer, check, client, finish, waitFor } from './replay-kit.mts'

const ME = 'me@example.test'
const HELLO = 'hello@example.test'
const TRIES = 7
const PDF = Buffer.from('%PDF-1.4\n% an invoice for the webhooks replay\n%%EOF\n')
const SIGNATURE_AGE_SECONDS = 300

interface Received {
    path: string
    id: string
    timestamp: number
    verified: boolean
    body: string
}
const received: Received[] = []
const secrets = new Map<string, string>()
const failing = new Set(['/down'])

function header(value: string | string[] | undefined) {
    return typeof value === 'string' ? value : ''
}

function verified(input: {
    secret: string
    id: string
    timestamp: string
    body: string
    signatures: string
}) {
    const key = Buffer.from(input.secret.slice('whsec_'.length), 'base64')
    const expected = Buffer.from(
        createHmac('sha256', key)
            .update(`${input.id}.${input.timestamp}.${input.body}`)
            .digest('base64')
    )
    const fresh = Math.abs(Date.now() / 1000 - Number(input.timestamp)) < SIGNATURE_AGE_SECONDS
    return (
        fresh &&
        input.signatures.split(' ').some((part) => {
            const given = Buffer.from(part.startsWith('v1,') ? part.slice(3) : '')
            return given.length === expected.length && timingSafeEqual(given, expected)
        })
    )
}

const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
        const path = request.url ?? '/'
        const body = Buffer.concat(chunks).toString('utf8')
        const id = header(request.headers['webhook-id'])
        const timestamp = header(request.headers['webhook-timestamp'])
        const secret = secrets.get(path) ?? ''
        received.push({
            path,
            id,
            timestamp: Number(timestamp),
            verified: verified({
                secret,
                id,
                timestamp,
                body,
                signatures: header(request.headers['webhook-signature']),
            }),
            body,
        })
        response.writeHead(failing.has(path) ? 500 : 200, { 'content-type': 'text/plain' })
        response.end(failing.has(path) ? 'Down for maintenance' : 'Thanks')
    })
})
const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        resolve(typeof address === 'object' && address ? address.port : 0)
    })
})
const RECEIVER = `http://127.0.0.1:${port}`

const root = new URL('..', import.meta.url).pathname
const configDir = join(root, '.workspace', 'replay-webhooks')
mkdirSync(configDir, { recursive: true })
const config = join(configDir, 'wrangler.jsonc')
writeFileSync(
    config,
    JSON.stringify({
        name: 'mail-replay-webhooks',
        main: '../../src/index.ts',
        compatibility_date: '2026-12-01',
        durable_objects: { bindings: [{ name: 'MAILBOX', class_name: 'Mailbox' }] },
        migrations: [{ tag: 'v1', new_sqlite_classes: ['Mailbox'] }],
        r2_buckets: [{ binding: 'BLOBS', bucket_name: 'mail-replay-webhooks' }],
        send_email: [{ name: 'EMAIL' }],
    })
)
const worker = await startWorker({
    config,
    vars: { WEBHOOK_RETRY_SECONDS: Array.from({ length: TRIES - 1 }, () => '1').join(',') },
})
const BASE = worker.base
const anonymous = client(BASE)

function parsed<T>(schema: z.ZodMiniType<T>, answer: Answer) {
    const result = schema.safeParse(answer.body)
    return result.success ? result.data : null
}

async function deliver(input: { to: string; subject: string; withPdf: boolean }) {
    const raw = [
        'From: Alice <alice@sender.test>',
        `To: <${input.to}>`,
        `Subject: ${input.subject}`,
        `Message-ID: <${crypto.randomUUID()}@sender.test>`,
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="mix"',
        '',
        '--mix',
        'Content-Type: text/plain; charset=utf-8',
        '',
        `Words of ${input.subject}.`,
        ...(input.withPdf
            ? [
                  '--mix',
                  'Content-Type: application/pdf; name="invoice.pdf"',
                  'Content-Disposition: attachment; filename="invoice.pdf"',
                  'Content-Transfer-Encoding: base64',
                  '',
                  PDF.toString('base64'),
              ]
            : []),
        '--mix--',
        '',
    ].join('\r\n')
    const url = `${BASE}/cdn-cgi/handler/email?from=alice%40sender.test&to=${encodeURIComponent(input.to)}`
    await fetch(url, { method: 'POST', body: raw })
}

function eventsAt(path: string) {
    return received
        .filter((request) => request.path === path)
        .map((request) => ({
            ...request,
            event: webhookEventSchema.safeParse(JSON.parse(request.body)),
        }))
}

function messageEvent(path: string, subject: string) {
    for (const request of eventsAt(path)) {
        if (
            request.event.success &&
            request.event.data.type === 'message.received' &&
            request.event.data.data.subject === subject
        ) {
            return { verified: request.verified, data: request.event.data.data }
        }
    }
    return null
}

async function main() {
    const enrolled = parsed(
        enrollResultSchema,
        await anonymous.post(
            '/v1/devices',
            { name: 'Owner phone', platform: 'ios' },
            bearer(worker.enrollSecret)
        )
    )
    if (!enrolled) throw new Error('The owner could not enroll')
    const owner = client(BASE, bearer(enrolled.token))
    await addAddresses(owner, [ME, HELLO])

    const add = (input: { path: string; addresses: string[]; includeText: boolean }) =>
        owner.post('/v1/webhooks', {
            url: `${RECEIVER}${input.path}`,
            addresses: input.addresses,
            includeText: input.includeText,
        })
    const everything = parsed(
        webhookSchema,
        await add({ path: '/all', addresses: [], includeText: true })
    )
    const hello = parsed(
        webhookSchema,
        await add({ path: '/hello', addresses: [HELLO], includeText: false })
    )
    if (!(everything && hello)) throw new Error('The webhooks were not added')
    secrets.set('/all', everything.secret)
    secrets.set('/hello', hello.secret)
    check(
        'an owner adds a webhook, and gets its secret',
        everything.secret.startsWith('whsec_') &&
            everything.enabled &&
            everything.deliveries.length === 0,
        everything
    )
    check(
        'a webhook needs https',
        (
            await owner.post('/v1/webhooks', {
                url: 'http://example.com/hook',
                addresses: [],
                includeText: false,
            })
        ).status === 400
    )

    await deliver({ to: ME, subject: 'Invoice for December', withPdf: true })
    await waitFor(async () => messageEvent('/all', 'Invoice for December') !== null)
    const invoice = messageEvent('/all', 'Invoice for December')
    check(
        'the receiver gets the new mail, signed with the secret',
        invoice?.verified === true &&
            invoice.data.ownAddress === ME &&
            invoice.data.from.address === 'alice@sender.test' &&
            invoice.data.attachments.some(
                (part) =>
                    part.filename === 'invoice.pdf' && part.size === PDF.length && !part.inline
            ),
        invoice
    )
    check(
        'with the text, when the webhook includes it',
        invoice?.data.text?.includes('Words of Invoice for December.') === true &&
            invoice.data.textTruncated === false,
        invoice?.data.text
    )
    await deliver({ to: HELLO, subject: 'Hello there', withPdf: false })
    await waitFor(async () => messageEvent('/hello', 'Hello there') !== null)
    const greeting = messageEvent('/hello', 'Hello there')
    check(
        "a webhook for one address gets that address's mail, without text when it leaves it out",
        greeting?.verified === true &&
            greeting.data.text === undefined &&
            greeting.data.ownAddress === HELLO,
        greeting
    )
    check(
        'and nothing of the other addresses',
        messageEvent('/hello', 'Invoice for December') === null &&
            messageEvent('/all', 'Hello there') !== null
    )
    const listed = parsed(webhookListSchema, await owner.get('/v1/webhooks'))
    const delivered = listed?.webhooks.find((webhook) => webhook.id === everything.id)?.deliveries
    check(
        'the list shows each delivery with its answer',
        delivered?.length === 2 &&
            delivered.every(
                (delivery) =>
                    delivery.state === 'delivered' &&
                    delivery.lastStatus === 200 &&
                    delivery.lastAnswer === 'Thanks' &&
                    delivery.attempts === 1
            ),
        delivered
    )

    await deliver({ to: 'stranger@example.test', subject: 'For a stranger', withPdf: false })
    await deliver({ to: ME, subject: 'After the stranger', withPdf: false })
    await waitFor(async () => messageEvent('/all', 'After the stranger') !== null)
    check(
        'mail for an address that the mailbox does not have posts nothing',
        messageEvent('/all', 'For a stranger') === null
    )

    const test = parsed(
        webhookDeliverySchema,
        await owner.post(`/v1/webhooks/${everything.id}/test`)
    )
    const testEvent = eventsAt('/all').find(
        (request) => request.event.success && request.event.data.type === 'webhook.test'
    )
    check(
        'the test posts a signed test event, and answers with the result',
        test?.state === 'delivered' && test.lastStatus === 200 && testEvent?.verified === true,
        test
    )

    const down = parsed(
        webhookSchema,
        await add({ path: '/down', addresses: [], includeText: false })
    )
    if (!down) throw new Error('The failing webhook was not added')
    secrets.set('/down', down.secret)
    await deliver({ to: ME, subject: 'Nobody home', withPdf: false })
    const ended = await waitFor(async () => {
        const list = parsed(webhookListSchema, await owner.get('/v1/webhooks'))
        return list?.webhooks.find((webhook) => webhook.id === down.id)?.enabled === false
    }, 60)
    const tries = eventsAt('/down')
    check(
        `a receiver that fails gets ${TRIES} tries of the same delivery, each signed afresh`,
        tries.length === TRIES &&
            new Set(tries.map((request) => request.id)).size === 1 &&
            tries.every((request) => request.verified) &&
            new Set(tries.map((request) => request.timestamp)).size > 1,
        tries.map((request) => ({ id: request.id, timestamp: request.timestamp }))
    )
    const off = parsed(webhookListSchema, await owner.get('/v1/webhooks'))?.webhooks.find(
        (webhook) => webhook.id === down.id
    )
    check(
        'and then the webhook is switched off, with the reason',
        ended &&
            off?.enabled === false &&
            off.disabledReason?.includes(`after ${TRIES} tries`) === true &&
            off.disabledReason.includes('500') &&
            off.deliveries[0]?.state === 'failed' &&
            off.deliveries[0].attempts === TRIES,
        off
    )
    await deliver({ to: ME, subject: 'Still nobody', withPdf: false })
    await waitFor(async () => messageEvent('/all', 'Still nobody') !== null)
    check('a webhook that is off gets no new mail', eventsAt('/down').length === TRIES)
    const failedTest = parsed(
        webhookDeliverySchema,
        await owner.post(`/v1/webhooks/${down.id}/test`)
    )
    const afterTest = parsed(webhookListSchema, await owner.get('/v1/webhooks'))?.webhooks.find(
        (webhook) => webhook.id === down.id
    )
    check(
        'its test still runs, and fails without retries',
        failedTest?.state === 'failed' &&
            failedTest.lastStatus === 500 &&
            failedTest.nextAttemptAt === null &&
            afterTest?.enabled === false,
        failedTest
    )
    const on = parsed(
        webhookSchema,
        await owner.patch(`/v1/webhooks/${down.id}`, { enabled: true })
    )
    check(
        'switching it on again clears the reason',
        on?.enabled === true && on.disabledReason === null,
        on
    )

    const member = parsed(
        userSchema,
        await owner.post('/v1/people', {
            name: 'Sam',
            username: 'sam',
            role: 'member',
            addresses: [HELLO],
        })
    )
    const invite = parsed(
        codeResultSchema,
        await owner.post('/v1/codes', { kind: 'invite', userId: member?.id ?? '' })
    )
    const session = parsed(
        sessionResultSchema,
        await anonymous.post('/v1/session', {
            code: invite?.code ?? '',
            name: 'Sam laptop',
            platform: 'web',
            mode: 'token',
        })
    )
    const asMember = client(BASE, bearer(session?.token ?? ''))
    check(
        'a member can neither see nor add webhooks',
        (await asMember.get('/v1/webhooks')).status === 403 &&
            (
                await asMember.post('/v1/webhooks', {
                    url: `${RECEIVER}/sam`,
                    addresses: [],
                    includeText: false,
                })
            ).status === 403 &&
            (await asMember.post(`/v1/webhooks/${everything.id}/test`)).status === 403
    )

    check('a webhook is deleted', (await owner.delete(`/v1/webhooks/${hello.id}`)).status === 204)
    check(
        'and is gone from the list',
        (parsed(webhookListSchema, await owner.get('/v1/webhooks'))?.webhooks ?? []).every(
            (webhook) => webhook.id !== hello.id
        )
    )
    check(
        'an unknown webhook is not found',
        (await owner.patch('/v1/webhooks/999', { enabled: false })).status === 404 &&
            (await owner.post('/v1/webhooks/999/test')).status === 404
    )
}

try {
    await main()
} finally {
    worker.stop()
    server.close()
}
finish()
