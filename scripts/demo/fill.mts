import { randomUUID } from 'node:crypto'
import {
    codeResultSchema,
    enrollResultSchema,
    labelSchema,
    sendResultSchema,
    settingsSchema,
    threadDetailSchema,
    threadPageSchema,
} from '@flaremail/worker/contract'
import { newPassword } from '@flaremail/worker/password'
import type * as z from 'zod/mini'
import { withBrowser } from '../checks/kit.mts'
import { type DemoFile, drawFiles } from './files.mts'
import {
    ALEX,
    CONVERSATIONS,
    type Conversation,
    DRAFT,
    type FileName,
    isAlex,
    LABELS,
    MEMBER,
    type Message,
    type Person,
    PHONE,
    SIGNATURES,
    STUDIO,
} from './mail.mts'

const HOUR = 60 * 60 * 1000
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function mailboxApi(base: string, token: string) {
    async function call(method: string, route: string, body?: unknown) {
        const response = await fetch(`${base}${route}`, {
            method,
            headers: {
                authorization: `Bearer ${token}`,
                ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
        if (!response.ok) {
            throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`)
        }
        return response
    }
    const read = async <T,>(schema: z.ZodMiniType<T>, route: string) =>
        schema.parse(await (await call('GET', route)).json())
    const write = async <T,>(
        schema: z.ZodMiniType<T>,
        method: string,
        route: string,
        body?: unknown
    ) => schema.parse(await (await call(method, route, body)).json())
    return { call, read, write }
}

const ASCII = /^[\x20-\x7e]*$/u
const LINE = /.{1,76}/gu

const header = (text: string) =>
    ASCII.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString('base64')}?=`
const people = (list: Person[]) =>
    list.map((person) => `${header(person.name)} <${person.address}>`).join(', ')
const domainOf = (address: string) => address.slice(address.indexOf('@') + 1)
const DOMAIN = /@[^@]+$/u
const base64 = (bytes: Buffer) => (bytes.toString('base64').match(LINE) ?? []).join('\r\n')

function part(type: string, bytes: Buffer, extra: string[] = []) {
    return [
        `Content-Type: ${type}`,
        'Content-Transfer-Encoding: base64',
        ...extra,
        '',
        base64(bytes),
    ].join('\r\n')
}

function multipart(type: string, parts: string[]) {
    const boundary = `demo-${randomUUID()}`
    return [
        `Content-Type: multipart/${type}; boundary="${boundary}"`,
        '',
        ...parts.map((each) => `--${boundary}\r\n${each}`),
        `--${boundary}--`,
        '',
    ].join('\r\n')
}

function rawMessage(input: {
    message: Message
    from: Person
    to: Person[]
    cc: Person[] | undefined
    date: number
    subject: string
    rfcId: string
    references: string[]
    unsubscribe: string | undefined
    files: Map<FileName, DemoFile>
}) {
    const { message } = input
    const domain = domainOf(input.from.address)
    const text = part('text/plain; charset=utf-8', Buffer.from(message.text))
    let body = message.html
        ? multipart('alternative', [
              text,
              part('text/html; charset=utf-8', Buffer.from(message.html)),
          ])
        : text
    if (message.files) {
        const attached = message.files.map((name) => {
            const file = input.files.get(name)
            if (!file) throw new Error(`No file ${name}`)
            return part(`${file.type}; name="${name}"`, file.bytes, [
                `Content-Disposition: attachment; filename="${name}"`,
            ])
        })
        body = multipart('mixed', [body, ...attached])
    }
    const last = input.references.at(-1)
    return [
        `Authentication-Results: mx.cloudflare.net; dkim=pass header.d=${domain}; spf=pass smtp.mailfrom=${input.from.address}; dmarc=pass header.from=${domain}`,
        `From: ${people([input.from])}`,
        `To: ${people(input.to)}`,
        ...(input.cc ? [`Cc: ${people(input.cc)}`] : []),
        `Subject: ${header(input.subject)}`,
        `Date: ${new Date(input.date).toUTCString()}`,
        `Message-ID: ${input.rfcId}`,
        ...(last ? [`In-Reply-To: ${last}`, `References: ${input.references.join(' ')}`] : []),
        ...(input.unsubscribe ? [`List-Unsubscribe: ${input.unsubscribe}`] : []),
        'MIME-Version: 1.0',
        body,
    ].join('\r\n')
}

export async function enroll(base: string, secret: string) {
    const response = await fetch(`${base}/v1/devices`, {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'MacBook Air', platform: 'web' }),
    })
    if (!response.ok) throw new Error(`Enroll: ${response.status} ${await response.text()}`)
    return enrollResultSchema.parse(await response.json()).token
}

export interface FillOptions {
    base: string
    token: string
    password: string
    domain?: string
    real?: boolean
}

export async function fillMailbox(options: FillOptions) {
    const own = (person: Person): Person =>
        options.domain && domainOf(person.address) === domainOf(ALEX.address)
            ? { ...person, address: person.address.replace(DOMAIN, `@${options.domain}`) }
            : person
    const owned = (list: Person[] | undefined) => list?.map(own)

    const { call, read, write } = mailboxApi(options.base, options.token)
    const act = (request: { ids: string[]; action: string; label?: string }) =>
        call('POST', '/v1/threads/actions', request)

    const hoursOf = new Map<string, number>()

    async function arrived(rfcId: string) {
        const bare = rfcId.slice(1, -1)
        for (let attempt = 0; attempt < 50; attempt++) {
            // biome-ignore lint/performance/noAwaitInLoops: each look waits for the one before
            const inbox = await read(threadPageSchema, '/v1/threads?view=inbox')
            const other = await read(threadPageSchema, '/v1/threads?view=other')
            for (const thread of [...inbox.threads.slice(0, 3), ...other.threads.slice(0, 3)]) {
                const detail = await read(threadDetailSchema, `/v1/threads/${thread.id}`)
                const message = detail.messages.find((each) => each.rfcMessageId?.includes(bare))
                if (message) return { threadId: thread.id, messageId: message.id }
            }
            await pause(100)
        }
        throw new Error(`${rfcId} did not arrive`)
    }

    async function deliver(
        conversation: Conversation,
        index: number,
        files: Map<FileName, DemoFile>
    ) {
        let threadId: string | null = null
        let parent: string | null = null
        const references: string[] = []
        for (const [position, message] of conversation.messages.entries()) {
            const subject = position === 0 ? conversation.subject : `Re: ${conversation.subject}`
            if (isAlex(message.from)) {
                // biome-ignore lint/performance/noAwaitInLoops: a conversation goes in its order
                const sent: z.infer<typeof sendResultSchema> = await write(
                    sendResultSchema,
                    'POST',
                    '/v1/send',
                    {
                        idempotencyKey: randomUUID(),
                        from: own(message.from),
                        to: owned(message.to),
                        cc: owned(message.cc) ?? [],
                        bcc: [],
                        subject,
                        text: message.text,
                        uploads: [],
                        context:
                            parent === null
                                ? { kind: 'new' }
                                : { kind: 'reply', messageId: parent },
                    }
                )
                threadId = sent.threadId
                parent = sent.messageId
                hoursOf.set(sent.messageId, message.hoursAgo)
                const detail = await read(threadDetailSchema, `/v1/threads/${sent.threadId}`)
                const rfcId = detail.messages.find(
                    (each) => each.id === sent.messageId
                )?.rfcMessageId
                if (rfcId) references.push(rfcId.startsWith('<') ? rfcId : `<${rfcId}>`)
                continue
            }
            const last = position === conversation.messages.length - 1
            if (last && conversation.unread && threadId !== null) {
                await act({ ids: [threadId], action: 'read' })
            }
            const rfcId = `<demo-${index}-${position}@${domainOf(message.from.address)}>`
            const recipients = [...message.to, ...(message.cc ?? [])]
            const atAlexDomain = (person: Person) =>
                domainOf(person.address) === domainOf(ALEX.address)
            const to = own(recipients.find(isAlex) ?? recipients.find(atAlexDomain) ?? ALEX)
            const raw = rawMessage({
                message,
                from: own(message.from),
                to: owned(message.to) ?? [],
                cc: owned(message.cc),
                date: Date.now() - message.hoursAgo * HOUR,
                subject,
                rfcId,
                references,
                unsubscribe: conversation.unsubscribe,
                files,
            })
            const query = new URLSearchParams({ from: message.from.address, to: to.address })
            const delivered = await fetch(`${options.base}/cdn-cgi/handler/email?${query}`, {
                method: 'POST',
                body: raw,
            })
            if (!delivered.ok) throw new Error(`Delivery failed: ${delivered.status}`)
            references.push(rfcId)
            const found = await arrived(rfcId)
            threadId = found.threadId
            parent = found.messageId
            hoursOf.set(found.messageId, message.hoursAgo)
        }
        if (threadId === null) throw new Error(`${conversation.subject} has no thread`)
        if (!conversation.unread) await act({ ids: [threadId], action: 'read' })
        return threadId
    }

    await call('PATCH', '/v1/me', { name: ALEX.name, username: 'alex' })
    await call('PUT', '/v1/me/password', { password: await newPassword(options.password) })
    for (const person of [ALEX, STUDIO]) {
        // biome-ignore lint/performance/noAwaitInLoops: two addresses
        await call('POST', '/v1/addresses', { address: own(person).address })
    }
    if (!options.real) {
        const { threads: welcome } = await read(threadPageSchema, '/v1/threads?view=inbox')
        await act({ ids: welcome.map((thread) => thread.id), action: 'delete' })
    }

    const files = await withBrowser(drawFiles)
    const threadOfConversation = new Map<Conversation, string>()
    for (const [index, conversation] of CONVERSATIONS.entries()) {
        if (options.real && conversation.demoOnly) continue
        // biome-ignore lint/performance/noAwaitInLoops: the Worker numbers mail in the order it arrives
        threadOfConversation.set(conversation, await deliver(conversation, index, files))
    }

    const labelIds = new Map<string, string>()
    for (const label of LABELS) {
        // biome-ignore lint/performance/noAwaitInLoops: labels keep their order
        labelIds.set(label.name, (await write(labelSchema, 'POST', '/v1/labels', label)).id)
    }
    for (const [conversation, threadId] of threadOfConversation) {
        const ids = [threadId]
        for (const name of conversation.labels ?? []) {
            // biome-ignore lint/performance/noAwaitInLoops: one change at a time
            await act({ ids, action: 'label', label: labelIds.get(name) })
        }
        if (conversation.starred) await act({ ids, action: 'star' })
        if (conversation.place) await act({ ids, action: conversation.place })
    }

    await call('PUT', `/v1/drafts/${randomUUID()}`, {
        rev: 0,
        content: {
            from: own(ALEX),
            to: DRAFT.to,
            cc: [],
            bcc: [],
            subject: DRAFT.subject,
            text: DRAFT.text,
            html: null,
            context: { kind: 'new' },
            files: [],
        },
    })
    const settings = await read(settingsSchema, '/v1/settings')
    const signatures = Object.fromEntries(
        Object.entries(SIGNATURES).map(([address, text]) => [
            own({ name: '', address }).address,
            text,
        ])
    )
    await call('PUT', '/v1/settings', { ...settings, signatures })
    await call('POST', '/v1/people', {
        name: MEMBER.name,
        username: 'sam',
        password: await newPassword(randomUUID()),
        role: 'member',
        addresses: MEMBER.addresses.map((address) => own({ name: '', address }).address),
    })
    const { code } = await write(codeResultSchema, 'POST', '/v1/codes', { kind: 'link' })
    await call('POST', '/v1/session', { code, ...PHONE, mode: 'token' })
    await call('POST', '/v1/webhooks', {
        url: 'https://hooks.rivera.example/mail',
        addresses: [],
        includeText: false,
    })
    return { threadOfConversation, hoursOf }
}
