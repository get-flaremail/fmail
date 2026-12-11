import { randomUUID } from 'node:crypto'
import { threadPageSchema } from '../shared/contract.ts'

export const USER_AGENT = 'mail-replay/1.0'

let failures = 0

export function check(name: string, pass: boolean, seen?: unknown) {
    const detail = pass || seen === undefined ? '' : `  →  ${JSON.stringify(seen).slice(0, 400)}`
    console.log(`${pass ? '✓' : '✗'} ${name}${detail}`)
    if (!pass) failures += 1
}

export function finish() {
    console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} checks failed.`)
    process.exitCode = failures === 0 ? 0 : 1
}

export interface Answer {
    status: number
    body: unknown
    headers: Headers
}

async function answerOf(response: Response): Promise<Answer> {
    const text = await response.text()
    let body: unknown = text
    try {
        body = text ? JSON.parse(text) : null
    } catch {}
    return { status: response.status, body, headers: response.headers }
}

export function client(base: string, auth: Record<string, string> = {}) {
    const call = async (method: string, path: string, body?: unknown, headers = {}) =>
        answerOf(
            await fetch(`${base}${path}`, {
                method,
                headers: {
                    'user-agent': USER_AGENT,
                    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                    ...auth,
                    ...headers,
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    return {
        get: (path: string, headers?: Record<string, string>) =>
            call('GET', path, undefined, headers),
        post: (path: string, body?: unknown, headers?: Record<string, string>) =>
            call('POST', path, body, headers),
        put: (path: string, body?: unknown) => call('PUT', path, body),
        patch: (path: string, body?: unknown) => call('PATCH', path, body),
        delete: (path: string, headers?: Record<string, string>) =>
            call('DELETE', path, undefined, headers),
    }
}

export type Client = ReturnType<typeof client>

export function bearer(token: string) {
    return { authorization: `Bearer ${token}` }
}

export async function addAddresses(owner: Client, addresses: readonly string[]) {
    for (const address of addresses) {
        // biome-ignore lint/performance/noAwaitInLoops: one address at a time
        const answer = await owner.post('/v1/addresses', { address })
        if (answer.status !== 201) throw new Error(`Adding ${address} failed with ${answer.status}`)
    }
}

export async function deleteWelcome(owner: Client) {
    const page = threadPageSchema.parse((await owner.get('/v1/threads?view=inbox')).body)
    const ids = page.threads
        .filter((thread) => thread.subject === 'Welcome to FlareMail')
        .map((thread) => thread.id)
    if (ids.length === 0) throw new Error('The mailbox has no welcome message')
    const answer = await owner.post('/v1/threads/actions', { ids, action: 'delete' })
    if (answer.status !== 204) throw new Error(`Deleting the welcome failed with ${answer.status}`)
}

export interface Mail {
    from: string
    to: string
    cc?: string
    subject: string
    text?: string
    messageId?: string
    inReplyTo?: string
    files?: readonly { name: string; bytes: number }[]
}

const BASE64_LINE = /.{1,76}/gu

export function rawMail(mail: Mail) {
    const headers = [
        `From: ${mail.from}`,
        `To: ${mail.to}`,
        ...(mail.cc ? [`Cc: ${mail.cc}`] : []),
        `Subject: ${mail.subject}`,
        `Message-ID: ${mail.messageId ?? `<${randomUUID()}@sender.test>`}`,
        `Date: ${new Date().toUTCString()}`,
        ...(mail.inReplyTo
            ? [`In-Reply-To: ${mail.inReplyTo}`, `References: ${mail.inReplyTo}`]
            : []),
    ]
    const text = `${mail.text ?? 'Hello.'}\r\n`
    if (!mail.files?.length) {
        return `${[...headers, 'Content-Type: text/plain; charset=utf-8'].join('\r\n')}\r\n\r\n${text}`
    }
    const boundary = `part-${randomUUID()}`
    const parts = [
        `Content-Type: text/plain; charset=utf-8\r\n\r\n${text}`,
        ...mail.files.map((file) =>
            [
                `Content-Type: application/octet-stream; name="${file.name}"`,
                `Content-Disposition: attachment; filename="${file.name}"`,
                'Content-Transfer-Encoding: base64',
                '',
                ...(Buffer.alloc(file.bytes, 'a').toString('base64').match(BASE64_LINE) ?? []),
                '',
            ].join('\r\n')
        ),
    ]
    return [
        ...headers,
        'MIME-Version: 1.0',
        `Content-Type: multipart/mixed; boundary="${boundary}"`,
        '',
        ...parts.map((part) => `--${boundary}\r\n${part}`),
        `--${boundary}--`,
        '',
    ].join('\r\n')
}

export async function deliver(base: string, mail: Mail) {
    const envelopeFrom = mail.from.match(/<([^>]+)>/u)?.[1] ?? mail.from
    const url = `${base}/cdn-cgi/handler/email?from=${encodeURIComponent(envelopeFrom)}&to=${encodeURIComponent(mail.to)}`
    const response = await fetch(url, {
        method: 'POST',
        body: rawMail(mail),
        headers: { 'user-agent': USER_AGENT },
    })
    return response.status
}

export async function setClock(base: string, at: number | null) {
    const response = await fetch(`${base}/replay/clock`, {
        method: 'POST',
        body: JSON.stringify({ at }),
    })
    if (!response.ok) throw new Error(`Setting the clock failed with ${response.status}`)
}

export async function sleep(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms))
}

export async function waitFor(ready: () => Promise<boolean>, seconds = 30) {
    for (let attempt = 0; attempt < seconds * 2; attempt++) {
        // biome-ignore lint/performance/noAwaitInLoops: each attempt waits for the one before
        if (await ready()) return true
        await sleep(500)
    }
    return false
}
