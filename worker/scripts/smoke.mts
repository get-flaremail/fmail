import { createHash, randomBytes, randomUUID } from 'node:crypto'
import PostalMime from 'postal-mime'

const BASE = process.env.MAIL_URL ?? ''
const TOKEN = process.env.MAIL_TOKEN ?? ''
const ADDRESS = process.env.MAIL_ADDRESS ?? ''
const USER_AGENT = 'mail-smoke/1.0'

type Json = Record<string, any>
const failures: string[] = []

function check(name: string, ok: boolean, detail?: unknown) {
    const suffix = ok || detail === undefined ? '' : `  →  ${JSON.stringify(detail).slice(0, 300)}`
    console.log(`${ok ? '✓' : '✗'} ${name}${suffix}`)
    if (!ok) failures.push(name)
}

async function call(path: string, init: RequestInit = {}) {
    return fetch(`${BASE}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${TOKEN}`, 'user-agent': USER_AGENT, ...init.headers },
    })
}

async function json(path: string, init: RequestInit = {}): Promise<Json> {
    return JSON.parse(await (await call(path, init)).text())
}

async function post(path: string, body: unknown): Promise<{ status: number; body: Json }> {
    const response = await call(path, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : {} }
}

async function sleep(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForDeliveredCopy(messageId: string) {
    for (let attempt = 0; attempt < 45; attempt++) {
        const response = await call(`/v1/messages/${messageId}/raw`)
        if (response.status === 200) return new Uint8Array(await response.arrayBuffer())
        await sleep(2000)
    }
    return null
}

function sha256(bytes: Uint8Array) {
    return createHash('sha256').update(bytes).digest('hex')
}

async function main() {
    if (!(BASE && TOKEN && ADDRESS)) throw new Error('Set MAIL_URL, MAIL_TOKEN and MAIL_ADDRESS')
    const marker = randomBytes(4).toString('hex')
    const subject = `Smoke ${marker}`
    const me = { name: 'Smoke Test', address: ADDRESS }

    const health = await json('/v1/health')
    check('the Worker answers', health.app === 'cloudflare-mail', health)

    const file = randomBytes(300_000)
    const uploadId = randomUUID()
    const upload = await call(`/v1/uploads/${uploadId}`, {
        method: 'PUT',
        body: file,
        headers: { 'content-type': 'application/octet-stream' },
    })
    check('an attachment uploads', upload.status === 201, await upload.text())

    const sent = await post('/v1/send', {
        idempotencyKey: randomUUID(),
        from: me,
        to: [me],
        cc: [],
        bcc: [],
        subject,
        text: `Smoke test ${marker}. The attachment must arrive unchanged.`,
        uploads: [{ id: uploadId, filename: 'smoke.bin', mimeType: 'application/octet-stream' }],
        context: { kind: 'new' },
    })
    check('a message with an attachment sends', sent.status === 201, sent.body)

    const raw = await waitForDeliveredCopy(sent.body.messageId)
    check('the message is delivered back to the Worker', raw !== null)
    if (!raw) return
    const email = await PostalMime.parse(raw)
    const content = email.attachments[0]?.content
    const received = content instanceof ArrayBuffer ? new Uint8Array(content) : null
    check(
        'the attachment arrives unchanged',
        received !== null && sha256(received) === sha256(file)
    )
    const auth =
        email.headers.find((header) => header.key === 'authentication-results')?.value ?? ''
    check(
        'SPF, DKIM and DMARC pass',
        ['spf=pass', 'dkim=pass', 'dmarc=pass'].every((v) => auth.includes(v)),
        auth
    )
    const thread = await json(`/v1/threads/${sent.body.threadId}`)
    check(
        'mail to ourselves lands in the inbox once',
        thread.thread?.mailbox === 'inbox' && thread.messages?.length === 1,
        thread.thread
    )

    const reply = await post('/v1/send', {
        idempotencyKey: randomUUID(),
        from: me,
        to: [me],
        cc: [],
        bcc: [],
        subject: `Re: ${subject}`,
        text: `Reply ${marker}.`,
        uploads: [],
        context: { kind: 'reply', messageId: sent.body.messageId },
    })
    check('a reply sends', reply.status === 201, reply.body)
    check('the reply joins the thread', reply.body.threadId === sent.body.threadId, reply.body)
    const replyRaw = reply.status === 201 ? await waitForDeliveredCopy(reply.body.messageId) : null
    const replyEmail = replyRaw ? await PostalMime.parse(replyRaw) : null
    const original = thread.messages?.[0]?.rfcMessageId
    check(
        'the reply carries In-Reply-To and References',
        replyEmail?.inReplyTo === original && Boolean(replyEmail?.references?.includes(original)),
        {
            inReplyTo: replyEmail?.inReplyTo,
            original,
        }
    )

    const search = await json(`/v1/search?q=${marker}`)
    check(
        'search finds the thread',
        search.threads?.some((t: Json) => t.id === sent.body.threadId),
        search
    )

    const deleted = await post('/v1/threads/actions', {
        ids: [sent.body.threadId],
        action: 'delete',
    })
    check('the test thread is deleted', deleted.status === 204, deleted.body)

    console.log(
        failures.length === 0 ? '\nAll checks passed.' : `\n${failures.length} checks failed.`
    )
    process.exitCode = failures.length === 0 ? 0 : 1
}

await main()
