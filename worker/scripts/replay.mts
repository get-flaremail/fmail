import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { buildCorpus, ME } from '../testing/corpus.ts'
import { freePort, startWorker } from './local-worker.mts'
import { client, deleteWelcome, waitFor } from './replay-kit.mts'

const IMAGE_SOURCE = /src="([^"]+)"/u
const SIGNATURE = /sig=[^&]+/u
const USER_AGENT = 'mail-replay/1.0'

type Json = Record<string, any>
const failures: string[] = []
let token = ''

function check(name: string, ok: boolean, detail?: unknown) {
    console.log(
        `${ok ? '✓' : '✗'} ${name}${ok || detail === undefined ? '' : `  →  ${JSON.stringify(detail).slice(0, 300)}`}`
    )
    if (!ok) failures.push(name)
}

async function api(path: string, init: RequestInit = {}) {
    return fetch(`${BASE}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${token}`, 'user-agent': USER_AGENT, ...init.headers },
    })
}

async function json(path: string, init: RequestInit = {}): Promise<Json> {
    const response = await api(path, init)
    const text = await response.text()
    try {
        return JSON.parse(text)
    } catch {
        return { status: response.status, text }
    }
}

async function post(path: string, body: unknown) {
    return api(path, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
    })
}

async function deliver(from: string, raw: Uint8Array) {
    const url = `${BASE}/cdn-cgi/handler/email?from=${encodeURIComponent(from)}&to=${encodeURIComponent(ME)}`
    const response = await fetch(url, {
        method: 'POST',
        body: raw,
        headers: { 'user-agent': USER_AGENT },
    })
    return response.status
}

const pushes: Json[][] = []
const pushStandIn = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/send') {
        response.writeHead(404).end()
        return
    }
    let body = ''
    request.on('data', (chunk) => {
        body += chunk
    })
    request.on('end', () => {
        const messages: Json[] = JSON.parse(body || '[]')
        pushes.push(messages)
        const data = messages.map((message) =>
            String(message.to).includes('dead')
                ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
                : { status: 'ok', id: randomUUID() }
        )
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ data }))
    })
})
const pushPort = await freePort()
pushStandIn.listen(pushPort)
const worker = await startWorker({ vars: { PUSH_URL: `http://localhost:${pushPort}` } })
const BASE = worker.base
const ENROLL_SECRET = worker.enrollSecret

async function patchDevice(patch: Json) {
    return api('/v1/devices/current', {
        method: 'PATCH',
        body: JSON.stringify(patch),
        headers: { 'content-type': 'application/json' },
    })
}

async function nextPush() {
    await waitFor(async () => pushes.length > 0, 15)
    return pushes[0]?.[0]
}

const pushMail = (subject: string) =>
    new TextEncoder().encode(
        `From: Ada Push <ada@sender.test>\r\nTo: ${ME}\r\nSubject: ${subject}\r\nMessage-ID: <${randomUUID()}@sender.test>\r\n\r\nHello.\r\n`
    )

async function sleep(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms))
}

async function allThreads(view: string) {
    const threads: Json[] = []
    let cursor = ''
    do {
        const page = await json(`/v1/threads?view=${view}${cursor ? `&cursor=${cursor}` : ''}`)
        threads.push(...page.threads)
        cursor = page.nextCursor ?? ''
    } while (cursor)
    return threads
}

async function waitForProcessing() {
    for (let attempt = 0; attempt < 60; attempt++) {
        const details = await Promise.all(
            (await allThreads('inbox')).map((thread) => json(`/v1/threads/${thread.id}`))
        )
        if (
            details.every((detail) =>
                detail.messages.every((message: Json) => message.body !== 'pending')
            )
        )
            return details
        await sleep(1000)
    }
    throw new Error('messages were still pending after 60 seconds')
}

function bySubject(details: Json[], subject: string) {
    return details.find((detail) =>
        detail.messages.some((message: Json) => message.subject === subject)
    )
}

async function bodyOf(message: Json) {
    return json(`/v1/messages/${message.id}/body`)
}

async function main() {
    const health = await json('/v1/health')
    check('health answers with the app id', health.app === 'cloudflare-mail', health)

    const enroll = await api('/v1/devices', {
        method: 'POST',
        body: JSON.stringify({ name: 'Replay', platform: 'ios' }),
        headers: { authorization: `Bearer ${ENROLL_SECRET}`, 'content-type': 'application/json' },
    })
    const enrolled: Json = JSON.parse(await enroll.text())
    token = enrolled.token
    await post('/v1/addresses', { address: ME })
    await deleteWelcome(client(BASE, { authorization: `Bearer ${token}` }))
    check(
        'a device enrolls with the enrollment secret',
        enroll.status === 201 && Boolean(token),
        enrolled
    )
    const reuse = await api('/v1/devices', {
        method: 'POST',
        body: JSON.stringify({ name: 'Again', platform: 'ios' }),
        headers: { authorization: `Bearer ${ENROLL_SECRET}`, 'content-type': 'application/json' },
    })
    check('the same enrollment secret works only once', reuse.status === 401)
    const stranger = await fetch(`${BASE}/v1/threads`, {
        headers: { authorization: 'Bearer nope.nope' },
    })
    check('a request with a forged token is refused', stranger.status === 401)

    const corpus = buildCorpus()
    for (const message of corpus) {
        const status = await deliver(message.from, message.raw)
        check(`delivers ${message.name}`, status >= 200 && status < 300, status)
    }
    const plain = corpus.find((message) => message.name === 'plain')
    if (plain) await deliver(plain.from, plain.raw)

    const details = await waitForProcessing()
    const inbox = await allThreads('inbox')
    check(
        'every message is processed',
        details.every((d) => d.messages.every((m: Json) => m.body !== 'failed')),
        details.flatMap((d) =>
            d.messages.filter((m: Json) => m.body === 'failed').map((m: Json) => m.subject)
        )
    )
    check(
        'one thread per conversation, and redelivered mail is stored once',
        inbox.length === corpus.length - 1,
        inbox.length
    )

    const lunch = bySubject(details, 'Lunch on Friday?')
    check(
        'a reply joins the thread of the message it answers',
        lunch?.messages.length === 2 && lunch.messages[1].subject === 'Re: Lunch on Friday?',
        lunch?.messages.map((m: Json) => m.subject)
    )
    check(
        'the reply snippet leaves out the quoted text',
        lunch?.thread.snippet === 'Never mind, I booked a table for noon.',
        lunch?.thread.snippet
    )

    const utf8 = bySubject(details, 'Café à la crème ☕')
    check('an encoded UTF-8 subject is decoded', Boolean(utf8))
    if (utf8)
        check(
            'a quoted-printable UTF-8 body is decoded',
            (await bodyOf(utf8.messages[0])).text?.includes('Café crème and a coffee ☕ for Jörg')
        )

    const latin1 = bySubject(details, 'Menü du jour')
    check('an ISO-8859-1 subject is decoded', Boolean(latin1))
    if (latin1)
        check(
            'an ISO-8859-1 body is decoded',
            (await bodyOf(latin1.messages[0])).text?.includes("soupe à l'oignon et crème brûlée")
        )

    const cp1252 = bySubject(details, 'Smart quotes')
    if (cp1252)
        check(
            'a Windows-1252 body is decoded',
            (await bodyOf(cp1252.messages[0])).text?.includes('“hello” and paid 5€')
        )

    const sjis = bySubject(details, '日本語')
    check(
        'an ISO-2022-JP subject is decoded',
        Boolean(sjis),
        details.map((d) => d.thread.subject)
    )
    if (sjis)
        check(
            'a Shift_JIS body is decoded',
            (await bodyOf(sjis.messages[0])).text?.includes('日本語のテストです')
        )

    const newsletter = bySubject(details, 'This week in widgets')
    if (newsletter) {
        const message = newsletter.messages[0]
        const body = await bodyOf(message)
        const html: string = body.html ?? ''
        check('HTML mail is served as HTML', body.kind === 'html', body.kind)
        for (const banned of [
            '<script',
            'onclick',
            'onload',
            'javascript:',
            'JAVASCRIPT:',
            '<iframe',
            '<form',
            '<input',
            'http-equiv',
            '<!--',
            'srcset',
            '<svg',
            '<link',
            'evil.test',
            'data:image/svg',
        ]) {
            check(`the cleaner removes ${banned}`, !html.includes(banned))
        }
        check('the cleaner keeps style elements', html.includes('<style>'))
        check(
            'the cleaner keeps safe links',
            html.includes('https://sender.test/article?id=1&amp;utm=mail')
        )
        const proxied = [...html.matchAll(/\/v1\/proxy\?url=([^&"]+)/gu)].map((match) =>
            decodeURIComponent(match[1] ?? '')
        )
        check(
            'remote images load through the proxy, with entities decoded',
            proxied.includes('https://cdn.sender.test/hero.png?w=600&h=300') &&
                proxied.includes('https://cdn.sender.test/bg.png'),
            proxied
        )
        check(
            'the preheader snippet has no invisible characters',
            message.snippet.startsWith('Fresh picks for this week This week in widgets'),
            message.snippet
        )
        check(
            'List-Unsubscribe is kept',
            message.listUnsubscribe?.includes('https://sender.test/unsubscribe')
        )
        const tampered = await fetch(
            `${BASE}/v1/proxy?url=${encodeURIComponent('https://evil.test/x.png')}&sig=AAAA`
        )
        check('a proxy link with a wrong signature is refused', tampered.status === 403)
    }

    const related = bySubject(details, 'Inline logo')
    if (related) {
        const html: string = (await bodyOf(related.messages[0])).html ?? ''
        check(
            'inline images point to signed file links',
            html.includes('/v1/files/att/') && !html.includes('cid:'),
            html
        )
        check(
            'an inline image is marked inline',
            related.messages[0].attachments[0]?.inline === true
        )
        check(
            'inline images do not mark the thread as having attachments',
            related.thread.hasAttachments === false
        )
        const src = html.match(IMAGE_SOURCE)?.[1]?.replaceAll('&amp;', '&') ?? ''
        const image = await fetch(`${BASE}${src}`)
        check(
            'the inline image downloads through its signed link',
            image.status === 200 && image.headers.get('content-type') === 'image/png',
            image.status
        )
    }

    const invoice = bySubject(details, 'Your invoice')
    if (invoice) {
        const attachment = invoice.messages[0].attachments[0]
        check(
            'an attachment keeps its name and type',
            attachment?.filename === 'invoice-december.pdf' &&
                attachment.mimeType === 'application/pdf',
            attachment
        )
        check('a thread with files is marked', invoice.thread.hasAttachments === true)
        const file = await fetch(`${BASE}${attachment.url}`)
        check(
            'an attachment downloads through its signed link',
            (await file.text()).startsWith('%PDF')
        )
        const forged = await fetch(`${BASE}${attachment.url.replace(SIGNATURE, 'sig=AAAA')}`)
        check('a file link with a wrong signature is refused', forged.status === 403)
    }

    const calendar = bySubject(details, 'Invitation: Planning')
    check(
        'a calendar invite keeps its .ics file',
        calendar?.messages[0].attachments[0]?.mimeType === 'text/calendar',
        calendar?.messages[0].attachments
    )

    const malformed = details.find((detail) => detail.thread.subject.startsWith('Raw 8-bit'))
    check(
        'a raw 8-bit subject is read as UTF-8',
        malformed?.thread.subject === 'Raw 8-bit ümlaut subject',
        malformed?.thread.subject
    )
    if (malformed)
        check(
            'a malformed message still shows its readable part',
            (await bodyOf(malformed.messages[0])).text?.includes('Second part survives')
        )

    const forwarded = bySubject(details, 'Fwd: The inner message')
    check(
        'a forwarded message is kept as an .eml attachment',
        forwarded?.messages[0].attachments.some((a: Json) => a.mimeType === 'message/rfc822'),
        forwarded?.messages[0].attachments
    )

    const phishing = bySubject(details, 'Urgent wire transfer')
    check(
        "only Cloudflare's first Authentication-Results header counts",
        phishing?.messages[0].auth?.dmarc === 'fail',
        phishing?.messages[0].auth
    )

    const large = bySubject(details, 'A 20 MB message')
    check(
        'a 20 MB message is processed',
        large?.messages[0].attachments[0]?.size === 14_500_000,
        large?.messages[0].attachments
    )

    for (const [query, subject] of [
        ['pineapples', 'Plain text hello'],
        ['ramen', 'Lunch on Friday?'],
        ['jorg', 'Café à la crème ☕'],
        ['invoice-december', 'Your invoice'],
    ] as const) {
        const result = await json(`/v1/search?q=${encodeURIComponent(query)}`)
        check(
            `search for "${query}" finds "${subject}"`,
            result.threads?.some((t: Json) => t.subject === subject),
            result.threads?.map((t: Json) => t.subject)
        )
    }

    const plainThread = bySubject(details, 'Plain text hello')
    if (plainThread) {
        const id = plainThread.thread.id
        await post('/v1/threads/actions', { ids: [id], action: 'archive' })
        const archived = await allThreads('archive')
        check(
            'archiving moves a thread out of the inbox',
            archived.some((t) => t.id === id) &&
                !(await allThreads('inbox')).some((t) => t.id === id)
        )
        await post('/v1/threads/actions', { ids: [id], action: 'read' })
        await post('/v1/threads/actions', { ids: [id], action: 'star' })
        const starred = await allThreads('starred')
        check(
            'read and star apply',
            starred.some((t) => t.id === id && t.unreadCount === 0)
        )
        await deliver(
            plain?.from ?? '',
            Buffer.from(
                `From: Plain Sender <plain@sender.test>\r\nTo: ${ME}\r\nSubject: Re: Plain text hello\r\nMessage-ID: <plain-2@sender.test>\r\nIn-Reply-To: <plain@sender.test>\r\n\r\nOne more thing.\r\n`
            )
        )
        await sleep(1500)
        check(
            'a reply brings an archived thread back to the inbox',
            (await allThreads('inbox')).some((t) => t.id === id && t.unreadCount === 1)
        )
    }

    const reply = lunch?.messages[1]
    if (reply) {
        const request = {
            idempotencyKey: randomUUID(),
            from: { name: 'Me', address: ME },
            to: [{ name: 'Alice', address: 'alice@sender.test' }],
            cc: [],
            bcc: [],
            subject: 'Re: Lunch on Friday?',
            text: 'Noon works. See you there!\n\n> Never mind, I booked a table for noon.',
            uploads: [],
            context: { kind: 'reply', messageId: reply.id },
        }
        const first = await post('/v1/send', request)
        const firstBody: Json = JSON.parse(await first.text())
        check('a reply sends', first.status === 201, firstBody)
        const again: Json = await JSON.parse(await (await post('/v1/send', request)).text())
        check(
            'sending again with the same key returns the first result',
            again.messageId === firstBody.messageId,
            again
        )
        const thread = await json(`/v1/threads/${lunch.thread.id}`)
        const sent = thread.messages?.at(-1)
        check(
            'the sent reply joins the conversation',
            sent?.direction === 'out' && sent.rfcMessageId?.startsWith('<'),
            sent
        )
        check(
            'the sent reply is in Sent',
            (await allThreads('sent')).some((t) => t.id === lunch.thread.id)
        )
        const sentBody = sent ? await bodyOf(sent) : {}
        check('the sent text is stored', sentBody.text?.startsWith('Noon works.'), sentBody)
    }

    const uploadId = randomUUID()
    const upload = await api(`/v1/uploads/${uploadId}`, {
        method: 'PUT',
        body: 'hello attachment',
        headers: { 'content-type': 'text/plain' },
    })
    check('an attachment uploads', upload.status === 201, await upload.text())
    const withFile = await post('/v1/send', {
        idempotencyKey: randomUUID(),
        from: { name: 'Me', address: ME },
        to: [{ name: '', address: 'bob@sender.test' }],
        cc: [],
        bcc: [],
        subject: 'Notes',
        text: 'Notes attached.',
        uploads: [{ id: uploadId, filename: 'notes.txt', mimeType: 'text/plain' }],
        context: { kind: 'new' },
    })
    const withFileBody: Json = JSON.parse(await withFile.text())
    check('a new message with an attachment sends', withFile.status === 201, withFileBody)
    const archive = await allThreads('archive')
    check(
        'a new conversation waits in the archive',
        archive.some((t) => t.id === withFileBody.threadId && t.hasAttachments)
    )
    const started = archive.find((t) => t.id === withFileBody.threadId)
    check(
        'a new conversation names its recipient',
        started?.sentTo?.length === 1 && started.sentTo[0]?.address === 'bob@sender.test',
        started?.sentTo
    )

    // Cloudflare delivers a copy of a message to our own address back to the mailbox
    const toSelf: Json = JSON.parse(
        await (
            await post('/v1/send', {
                idempotencyKey: randomUUID(),
                from: { name: 'Me', address: ME },
                to: [{ name: 'Me', address: ME }],
                cc: [],
                bcc: [],
                subject: 'Note to self',
                text: 'Buy stamps.',
                uploads: [],
                context: { kind: 'new' },
            })
        ).text()
    )
    const toSelfId = (await json(`/v1/threads/${toSelf.threadId}`)).messages?.[0]?.rfcMessageId
    const changesBefore = (await json('/v1/status')).changes
    await deliver(
        ME,
        Buffer.from(
            `From: Me <${ME}>\r\nTo: ${ME}\r\nSubject: Note to self\r\nMessage-ID: ${toSelfId}\r\n\r\nBuy stamps.\r\n`
        )
    )
    const changesAfter = (await json('/v1/status')).changes
    check(
        'the copy of a message to oneself brings its conversation to the inbox, as a change',
        (await allThreads('inbox')).some((t) => t.id === toSelf.threadId) &&
            changesAfter > changesBefore,
        { changesBefore, changesAfter }
    )

    const before = (await json('/v1/status')).storage?.r2Bytes ?? 0
    if (large) {
        await post('/v1/threads/actions', { ids: [large.thread.id], action: 'trash' })
        check(
            'trash moves a thread to Trash',
            (await allThreads('trash')).some((t) => t.id === large.thread.id)
        )
        await post('/v1/threads/actions', { ids: [large.thread.id], action: 'delete' })
        const after = (await json('/v1/status')).storage?.r2Bytes ?? 0
        check('deleting for good frees its storage', before - after > 20_000_000, { before, after })
        const gone = await api(`/v1/threads/${large.thread.id}`)
        check('a deleted thread is gone', gone.status === 404)
    }

    const note = (subject: string) =>
        post('/v1/send', {
            idempotencyKey: randomUUID(),
            from: { name: 'Me', address: ME },
            to: [{ name: '', address: 'bob@sender.test' }],
            cc: [],
            bcc: [],
            subject,
            text: subject,
            uploads: [],
            context: { kind: 'new' },
        }).then(async (response): Promise<Json> => JSON.parse(await response.text()))
    const newest = await note('Newest thread')
    await post('/v1/threads/actions', { ids: [newest.threadId], action: 'delete' })
    const next = await note('After a delete')
    check(
        'ids are never reused after a delete',
        Number(next.threadId) > Number(newest.threadId) &&
            Number(next.messageId) > Number(newest.messageId),
        { newest, next }
    )

    const status = await json('/v1/status')
    check(
        'status reports storage and unread counts',
        status.storage?.r2Bytes > 0 &&
            status.storage?.dbBytes > 0 &&
            typeof status.inboxUnread === 'number',
        status
    )
    check(
        'status counts unread inbox threads by address',
        status.unreadByAddress?.[ME] === status.inboxUnread,
        status.unreadByAddress
    )
    const unread = await json('/v1/threads?view=inbox&unread=1')
    const firstPage = await json('/v1/threads?view=inbox')
    check(
        'the unread filter keeps only threads with unread mail',
        unread.threads?.length > 0 &&
            unread.threads.every((t: Json) => t.unreadCount > 0) &&
            unread.threads.length ===
                firstPage.threads?.filter((t: Json) => t.unreadCount > 0).length,
        { unread: unread.threads?.length, inbox: firstPage.threads?.length }
    )
    const devices = await json('/v1/devices')
    check(
        'the device list marks this device',
        Array.isArray(devices) && devices.some((d: Json) => d.current),
        devices
    )
    const contacts = await json('/v1/contacts')
    check(
        'people we wrote to come first in contacts',
        contacts[0]?.address === 'alice@sender.test' || contacts[0]?.address === 'bob@sender.test',
        contacts.slice?.(0, 3)
    )

    await patchDevice({ pushToken: 'h1.replay' })
    pushes.length = 0
    await deliver('ada@sender.test', pushMail('Push one'))
    const notified = await nextPush()
    const { inboxUnread } = await json('/v1/status')
    check(
        'new mail notifies the device with its sender, subject, start, thread and badge',
        notified?.to === 'h1.replay' &&
            notified.title === 'Ada Push' &&
            notified.subtitle === 'Push one' &&
            notified.body === 'Hello.' &&
            /^\d+$/u.test(notified.data?.threadId ?? '') &&
            notified.badge === inboxUnread,
        { notified, inboxUnread }
    )
    const thisDevice = devices.find((d: Json) => d.current)
    check(
        'a notification names the device that it goes to, so a phone with several accounts knows which one',
        typeof thisDevice?.id === 'string' && notified?.data?.device === thisDevice.id,
        { data: notified?.data, device: thisDevice?.id }
    )
    const fromElsewhere = await fetch(`${BASE}/v1/health`, {
        headers: { origin: 'https://inbox.flaremail.app' },
    })
    check(
        'a page on another origin may read how long to wait after a refusal',
        (fromElsewhere.headers.get('access-control-expose-headers') ?? '').includes('retry-after'),
        Object.fromEntries(fromElsewhere.headers)
    )
    await patchDevice({ pushExcerpt: false })
    pushes.length = 0
    await deliver('ada@sender.test', pushMail('Push two'))
    const short = await nextPush()
    check(
        'without excerpts, a notification shows the sender and the subject',
        short?.title === 'Ada Push' && short.body === 'Push two' && short.subtitle === undefined,
        short
    )
    await patchDevice({ pushPreview: false })
    pushes.length = 0
    await deliver('ada@sender.test', pushMail('Push three'))
    const hidden = await nextPush()
    check(
        'without previews, a notification only says New mail',
        hidden?.title === 'New mail' && hidden.body === undefined && hidden.subtitle === undefined,
        hidden
    )
    await patchDevice({ pushToken: 'h1.dead' })
    await deliver('ada@sender.test', pushMail('Push four'))
    let current: Json | undefined
    await waitFor(async () => {
        current = (await json('/v1/devices')).find?.((d: Json) => d.current)
        return current?.push === false
    }, 15)
    check('a handle that the service refuses is dropped', current?.push === false, current)
    check('a device reports that it hides previews', current?.pushPreview === false, current)
    check('a device reports that it hides excerpts', current?.pushExcerpt === false, current)

    const overview = await json('/v1/storage')
    const sizes: number[] = overview.conversations?.map((item: Json) => item.bytes) ?? []
    check(
        'the storage overview lists conversations from the largest down',
        sizes.length > 0 && sizes.every((size, index) => index === 0 || sizes[index - 1] >= size),
        sizes
    )
    check(
        'the storage overview lists attachments that are not inline',
        overview.attachments?.length > 0 &&
            overview.attachments.every((item: Json) => item.bytes > 0 && item.filename),
        overview.attachments?.slice(0, 3)
    )
    const largest = overview.conversations[0]
    await post('/v1/threads/actions', { ids: [largest.id], action: 'trash' })
    const trashed = (await json('/v1/storage')).trash
    check(
        'the trash counts its conversations and bytes',
        trashed.threads >= 1 && trashed.bytes >= largest.bytes,
        trashed
    )
    const storedBefore = (await json('/v1/status')).storage.r2Bytes
    const emptied: Json = JSON.parse(
        await (await api('/v1/trash/empty', { method: 'POST' })).text()
    )
    const afterEmpty = await json('/v1/storage')
    const storedAfter = (await json('/v1/status')).storage.r2Bytes
    check(
        'emptying the trash deletes its conversations for good',
        emptied.threads === trashed.threads &&
            afterEmpty.trash.threads === 0 &&
            storedAfter === storedBefore - trashed.bytes,
        { emptied, trash: afterEmpty.trash, storedBefore, storedAfter }
    )
    check(
        'an emptied conversation is gone',
        (await api(`/v1/threads/${largest.id}`)).status === 404
    )

    const erased = await json('/v1/storage/erase', { method: 'POST' })
    const again = await json('/v1/storage/erase', { method: 'POST' })
    check(
        'erasing deletes every stored file',
        erased.done === true && erased.deleted > 0 && again.done === true && again.deleted === 0,
        { erased, again }
    )

    console.log(
        failures.length === 0 ? '\nAll checks passed.' : `\n${failures.length} checks failed.`
    )
    process.exitCode = failures.length === 0 ? 0 : 1
}

try {
    await main()
} finally {
    pushStandIn.close()
    worker.stop()
}
