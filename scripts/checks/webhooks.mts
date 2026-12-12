// Usage: npm run dev, then node scripts/checks/webhooks.mts
import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { webhookEventSchema, webhookListSchema } from '@flaremail/worker/contract'
import { APP, check, eventually, finish, shows, withBrowser } from './kit.mts'
import { asOwner, deliverRaw, signIn } from './mailbox.mts'

const run = Date.now() % 100_000
const SUBJECT = `Webhook check ${run}`
const WAIT_MS = 15_000

interface Received {
    type: string
    subject: string | null
    text: string | null
    verified: boolean
}
const received: Received[] = []
let secret = ''

function header(value: string | string[] | undefined) {
    return typeof value === 'string' ? value : ''
}

function verified(input: { id: string; timestamp: string; body: string; signatures: string }) {
    if (!secret) return false
    const key = Buffer.from(secret.slice('whsec_'.length), 'base64')
    const expected = Buffer.from(
        createHmac('sha256', key)
            .update(`${input.id}.${input.timestamp}.${input.body}`)
            .digest('base64')
    )
    return input.signatures.split(' ').some((part) => {
        const given = Buffer.from(part.startsWith('v1,') ? part.slice(3) : '')
        return given.length === expected.length && timingSafeEqual(given, expected)
    })
}

const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        const event = webhookEventSchema.safeParse(JSON.parse(body))
        const message =
            event.success && event.data.type === 'message.received' ? event.data.data : null
        received.push({
            type: event.success ? event.data.type : 'unknown',
            subject: message?.subject ?? null,
            text: message?.text ?? null,
            verified: verified({
                id: header(request.headers['webhook-id']),
                timestamp: header(request.headers['webhook-timestamp']),
                body,
                signatures: header(request.headers['webhook-signature']),
            }),
        })
        response.writeHead(200, { 'content-type': 'text/plain' })
        response.end('Thanks')
    })
})
const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        resolve(typeof address === 'object' && address ? address.port : 0)
    })
})
const HOOK = `http://127.0.0.1:${port}/hook-${run}`

try {
    await withBrowser(async (browser) => {
        const problems: string[] = []
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
        context.on('weberror', (error) => problems.push(error.error().message))
        const page = await context.newPage()
        await signIn(page)

        await page.goto(`${APP}/settings/webhooks`)
        await page.getByRole('button', { name: 'Add a webhook' }).click()
        const form = page.getByRole('dialog', { name: 'Add a webhook' })
        await form.getByRole('textbox', { name: 'Address on the web' }).fill(HOOK)
        await form.getByRole('checkbox', { name: 'Include the text of each message' }).check()
        await form.getByRole('button', { name: 'Add' }).click()
        const card = page.getByRole('listitem', { name: HOOK })
        check(
            'an owner adds a webhook, which is on',
            (await shows(card)) && (await card.getByRole('switch', { name: 'On' }).isChecked())
        )
        await card.getByRole('button', { name: 'Show' }).click()
        secret = await card.getByRole('textbox', { name: 'Secret' }).inputValue()
        check('its secret shows on request', secret.startsWith('whsec_'), secret.slice(0, 6))

        await card.getByRole('button', { name: 'Send a test' }).click()
        check(
            'the test reaches the receiver, signed with that secret',
            await eventually(
                async () => received.some((each) => each.type === 'webhook.test' && each.verified),
                WAIT_MS
            ),
            received
        )
        check(
            'the app says that the test was delivered',
            await shows(
                page.getByRole('status').filter({ hasText: 'The test was delivered (200).' })
            )
        )
        const deliveries = card.getByRole('list', { name: 'Deliveries' })
        check(
            'the deliveries show the test and its answer',
            await shows(
                deliveries
                    .getByRole('listitem')
                    .filter({ hasText: 'Test' })
                    .filter({ hasText: 'Delivered · 200' })
            )
        )

        await deliverRaw(
            'alice@sender.test',
            'me@example.test',
            new TextEncoder().encode(
                [
                    'From: Alice <alice@sender.test>',
                    'To: <me@example.test>',
                    `Subject: ${SUBJECT}`,
                    `Message-ID: <webhook-${run}@sender.test>`,
                    'Content-Type: text/plain; charset=utf-8',
                    '',
                    'Words for the webhook.',
                    '',
                ].join('\r\n')
            )
        )
        check(
            'new mail reaches the receiver, signed, with its text',
            await eventually(
                async () =>
                    received.some(
                        (each) =>
                            each.subject === SUBJECT &&
                            each.verified &&
                            each.text?.includes('Words for the webhook.') === true
                    ),
                WAIT_MS
            ),
            received
        )
        await page.reload()
        check(
            'and the deliveries show it',
            await shows(
                deliveries
                    .getByRole('listitem')
                    .filter({ hasText: 'New mail' })
                    .filter({ hasText: 'Delivered · 200' })
            )
        )

        await card.getByRole('switch', { name: 'On' }).uncheck()
        check(
            'it can be switched off',
            await eventually(
                async () => !(await card.getByRole('switch', { name: 'On' }).isChecked())
            )
        )
        await card.getByRole('button', { name: 'Delete' }).click()
        await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
        check('and deleted', await eventually(async () => (await card.count()) === 0))

        check('no page had an error', problems.length === 0, problems)
        await context.close()
    })
} finally {
    server.close()
    const { webhooks } = webhookListSchema.parse(await asOwner('GET', '/v1/webhooks'))
    for (const webhook of webhooks.filter((each) => each.url === HOOK)) {
        await asOwner('DELETE', `/v1/webhooks/${webhook.id}`)
    }
}

finish()
