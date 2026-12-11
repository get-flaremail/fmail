import { randomUUID } from 'node:crypto'
import * as z from 'zod/mini'
import {
    enrollResultSchema,
    sendResultSchema,
    threadDetailSchema,
    threadPageSchema,
} from '../shared/contract.ts'
import { startReplayWorker } from './local-worker.mts'
import {
    type Answer,
    addAddresses,
    bearer,
    type Client,
    check,
    client,
    deleteWelcome,
    finish,
    setClock,
    waitFor,
} from './replay-kit.mts'

const ME = 'me@example.test'
const BOB = 'bob@sender.test'
const ADDRESS = /<([^>]+)>/u

const worker = await startReplayWorker('replay-delivery')
const BASE = worker.base
const anonymous = client(BASE)

function parsed<T>(schema: z.ZodMiniType<T>, answer: Answer) {
    const result = schema.safeParse(answer.body)
    return result.success ? result.data : null
}

function mail(input: {
    messageId: string
    subject: string
    text: string
    from?: string
    to?: string
}) {
    return [
        `From: ${input.from ?? 'Ada <ada@sender.test>'}`,
        `To: ${input.to ?? ME}`,
        `Subject: ${input.subject}`,
        `Message-ID: ${input.messageId}`,
        'Date: Thu, 17 Dec 2026 10:00:00 +0000',
        'Content-Type: text/plain; charset=utf-8',
        '',
        input.text,
        '',
    ].join('\r\n')
}

async function deliverRaw(raw: string) {
    const from = ADDRESS.exec(raw)?.[1] ?? 'sender@sender.test'
    const url = `${BASE}/cdn-cgi/handler/email?from=${encodeURIComponent(from)}&to=${encodeURIComponent(ME)}`
    const response = await fetch(url, { method: 'POST', body: raw })
    if (!response.ok) throw new Error(`The delivery failed with ${response.status}`)
}

async function runAlarm() {
    await fetch(`${BASE}/replay/alarm`, { method: 'POST' })
}

async function files(prefix: string) {
    const answer = await fetch(`${BASE}/replay/files?prefix=${encodeURIComponent(prefix)}`)
    return z
        .object({ keys: z.array(z.string()) })
        .parse(await answer.json())
        .keys.toSorted()
}

async function nextAlarm() {
    const answer = await fetch(`${BASE}/replay/alarm`)
    return z.object({ at: z.nullable(z.number()) }).parse(await answer.json()).at
}

const clock = (at: number | null) => setClock(BASE, at)

async function faults(given: { failReadsPrefix?: string; failWritesPrefix?: string }) {
    await fetch(`${BASE}/replay/faults`, {
        method: 'POST',
        body: JSON.stringify({
            failReadsPrefix: given.failReadsPrefix ?? null,
            failWritesPrefix: given.failWritesPrefix ?? null,
            holdReadsPrefix: null,
        }),
    })
}

function nested(subject: string) {
    const depth = 300
    const lines = [
        'From: Ada <ada@sender.test>',
        `To: ${ME}`,
        `Subject: ${subject}`,
        `Message-ID: <${randomUUID()}@sender.test>`,
        'MIME-Version: 1.0',
    ]
    for (let level = 0; level < depth; level++) {
        lines.push(`Content-Type: multipart/mixed; boundary="b${level}"`, '', `--b${level}`)
    }
    lines.push('Content-Type: text/plain', '', 'Deep inside.', '')
    for (let level = depth - 1; level >= 0; level--) lines.push(`--b${level}--`)
    return lines.join('\r\n')
}

async function threadsIn(as: Client, view: string) {
    return parsed(threadPageSchema, await as.get(`/v1/threads?view=${view}`))?.threads ?? []
}

async function firstMessage(as: Client, threadId: string) {
    return parsed(threadDetailSchema, await as.get(`/v1/threads/${threadId}`))?.messages[0] ?? null
}

async function readingOf(as: Client, subject: string) {
    const thread = (await threadsIn(as, 'inbox')).find((each) => each.subject === subject)
    return thread ? ((await firstMessage(as, thread.id))?.body ?? null) : null
}

async function original(as: Client, messageId: string) {
    const answer = await as.get(`/v1/messages/${messageId}/raw`)
    return { status: answer.status, text: typeof answer.body === 'string' ? answer.body : '' }
}

async function bodyText(as: Client, messageId: string) {
    const answer = await as.get(`/v1/messages/${messageId}/body`)
    const body = z.object({ text: z.optional(z.string()) }).safeParse(answer.body)
    return body.success ? (body.data.text ?? '') : ''
}

async function send(as: Client, to: string, subject: string) {
    const sent = parsed(
        sendResultSchema,
        await as.post('/v1/send', {
            idempotencyKey: randomUUID(),
            from: { name: 'Me', address: ME },
            to: [{ name: '', address: to }],
            cc: [],
            bcc: [],
            subject,
            text: `${subject}.`,
            uploads: [],
            context: { kind: 'new' },
        })
    )
    if (!sent) throw new Error(`"${subject}" was not sent`)
    const message = await firstMessage(as, sent.threadId)
    if (!message?.rfcMessageId) throw new Error(`"${subject}" has no Message-ID`)
    return { ...sent, rfcMessageId: message.rfcMessageId }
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
    await addAddresses(owner, [ME])
    await deleteWelcome(owner)

    const first = mail({
        messageId: '<again@sender.test>',
        subject: 'Comes again',
        text: 'Hello.\r\n\r\n-- \r\nFooter one',
    })
    await deliverRaw(first)
    let messageId = ''
    const read = await waitFor(async () => {
        const thread = (await threadsIn(owner, 'inbox')).find(
            (each) => each.subject === 'Comes again'
        )
        const message = thread ? await firstMessage(owner, thread.id) : null
        messageId = message?.id ?? ''
        return message !== null && message.body !== 'pending'
    })
    if (!read) throw new Error('The first delivery was not read')
    const stored = await files('raw/')
    await deliverRaw(first.replace('Footer one', 'Footer two'))
    await runAlarm()
    const kept = await original(owner, messageId)
    check(
        'a message that comes again with other content keeps its first original',
        kept.status === 200 &&
            kept.text.includes('Footer one') &&
            !kept.text.includes('Footer two'),
        kept
    )
    check(
        'and shows the text of the first',
        (await bodyText(owner, messageId)).includes('Footer one')
    )
    const afterSecond = await files('raw/')
    check(
        'and the file of the second delivery is deleted',
        stored.length > 0 && JSON.stringify(afterSecond) === JSON.stringify(stored),
        { stored, afterSecond }
    )
    await deliverRaw(first)
    await runAlarm()
    const again = await original(owner, messageId)
    const afterSame = await files('raw/')
    check(
        'the same delivery again keeps its original, and leaves no file behind',
        again.status === 200 &&
            again.text.includes('Footer one') &&
            JSON.stringify(afterSame) === JSON.stringify(stored),
        { status: again.status, stored, afterSame }
    )

    const plans = await send(owner, BOB, 'Plans for Friday')
    await deliverRaw(
        mail({
            messageId: plans.rfcMessageId,
            from: `Bob <${BOB}>`,
            to: BOB,
            subject: 'Plans for Friday',
            text: 'Not what was sent.',
        })
    )
    await runAlarm()
    const forged = await original(owner, plans.messageId)
    check(
        'a copy of a sent message, to an address that it did not go to, does not become its original',
        forged.status === 404,
        forged
    )
    const archived = (await threadsIn(owner, 'archive')).some(
        (thread) => thread.id === plans.threadId
    )
    const inbox = (await threadsIn(owner, 'inbox')).some((thread) => thread.id === plans.threadId)
    check('and leaves its conversation in the archive', archived && !inbox, { archived, inbox })

    const note = await send(owner, ME, 'Note to self')
    await deliverRaw(
        mail({
            messageId: note.rfcMessageId,
            from: `Me <${ME}>`,
            subject: 'Note to self',
            text: 'Note to self.',
        })
    )
    await runAlarm()
    const copy = await original(owner, note.messageId)
    check(
        'a copy that comes to an address that the message went to becomes its original, in the inbox',
        copy.status === 200 &&
            copy.text.includes('Note to self.') &&
            (await threadsIn(owner, 'inbox')).some((thread) => thread.id === note.threadId),
        copy
    )

    const MINUTE = 60_000
    const start = Date.now()
    await clock(start)
    await deliverRaw(nested('Too deep'))
    await deliverRaw(
        mail({ messageId: `<${randomUUID()}@sender.test>`, subject: 'Fine', text: 'Fine.' })
    )
    await runAlarm()
    const fine = await waitFor(async () => (await readingOf(owner, 'Fine')) === 'text', 10)
    await runAlarm()
    const firstTry = { state: await readingOf(owner, 'Too deep'), next: await nextAlarm() }
    check(
        'a message that fails to be read waits a minute for its next try',
        firstTry.state === 'pending' && firstTry.next === start + MINUTE,
        { ...firstTry, expected: start + MINUTE }
    )
    check('and the alarm goes on to the messages after it', firstTry.state === 'pending' && fine)
    const tries: unknown[] = []
    for (const minute of [1, 6, 36]) {
        for (const at of [start + minute * MINUTE - 1000, start + minute * MINUTE]) {
            await clock(at)
            await runAlarm()
            const state = await readingOf(owner, 'Too deep')
            tries.push([(at - start) / 1000, state, state === 'failed' ? null : await nextAlarm()])
        }
    }
    const tryAt = (minute: number) => start + minute * MINUTE
    check(
        'then 5 minutes, then 30, and it is given up when its fourth try fails',
        JSON.stringify(tries) ===
            JSON.stringify([
                [59, 'pending', tryAt(1)],
                [60, 'pending', tryAt(6)],
                [359, 'pending', tryAt(6)],
                [360, 'pending', tryAt(36)],
                [2159, 'pending', tryAt(36)],
                [2160, 'failed', null],
            ]),
        tries
    )

    const outage = async (
        fault: { failReadsPrefix?: string; failWritesPrefix?: string },
        subject: string
    ) => {
        const from = start + 40 * MINUTE + (fault.failReadsPrefix ? 0 : 10 * MINUTE)
        await clock(from)
        await faults(fault)
        await deliverRaw(
            mail({ messageId: `<${randomUUID()}@sender.test>`, subject, text: `${subject}.` })
        )
        for (let minute = 0; minute < 6; minute++) {
            await clock(from + minute * MINUTE)
            await runAlarm()
        }
        const during = await readingOf(owner, subject)
        await faults({})
        await clock(from + 6 * MINUTE)
        await runAlarm()
        return { during, after: await readingOf(owner, subject) }
    }
    const unread = await outage({ failReadsPrefix: 'raw/' }, 'Unread for a while')
    check(
        "a failure of R2 to read a message's file does not count as a try",
        unread.during === 'pending' && unread.after === 'text',
        unread
    )
    const unwritten = await outage({ failWritesPrefix: 'body/' }, 'Unwritten for a while')
    check(
        'nor a failure to write its text',
        unwritten.during === 'pending' && unwritten.after === 'text',
        unwritten
    )
    await clock(null)
}

try {
    await main()
} finally {
    await worker.stop()
}
finish()
