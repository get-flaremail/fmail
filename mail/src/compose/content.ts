import {
    type Body,
    baseAddress,
    type DraftContent,
    type Message,
    type Person,
    personSchema,
    type ThreadSummary,
} from '@flaremail/worker/contract'
import { htmlToText } from '@flaremail/worker/text'
import { mailText, toMailHtml } from '@/compose/mail-html.ts'
import { exactDate } from '@/lib/format.ts'

const REPLY_PREFIX = /^re:\s*/iu
const FORWARD_PREFIX = /^(?:fwd?|fw):\s*/iu
const NAMED = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/u

export interface Sender {
    addresses: readonly string[]
    names: Readonly<Record<string, string>>
    signatures: Readonly<Record<string, string>>
    name: string
}

function escapeHtml(text: string) {
    return text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}

export function linesToHtml(text: string) {
    return text
        .split('\n')
        .map((line) => `<p>${escapeHtml(line)}</p>`)
        .join('')
}

function signatureHtml(signature: string) {
    const lines = signature
        .trim()
        .split('\n')
        .map((line) => line.replace(/\s+/gu, ' ').trim())
    return signature.trim()
        ? toMailHtml(`<p></p><p>--&nbsp;</p>${linesToHtml(lines.join('\n'))}`)
        : ''
}

function textOf(message: Message, body: Body | undefined) {
    if (body?.kind === 'text') return body.text
    if (body?.kind === 'html') return htmlToText(body.html)
    return message.snippet
}

function valid(people: readonly { name: string; address: string }[]) {
    return people.flatMap((person) => {
        const parsed = personSchema.safeParse(person)
        return parsed.success ? [parsed.data] : []
    })
}

function personOf(entry: string): Person | null {
    const match = entry.match(NAMED)
    const candidate = match
        ? { name: match[1]?.trim() ?? '', address: match[2]?.trim() ?? '' }
        : { name: '', address: entry.trim() }
    const parsed = personSchema.safeParse(candidate)
    return parsed.success ? parsed.data : null
}

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function withAddresses(people: readonly Person[], entries: readonly string[]) {
    const found: Person[] = []
    const rest: string[] = []
    for (const entry of entries) {
        const person = personOf(entry)
        if (person) found.push(person)
        else if (entry.trim()) rest.push(entry.trim())
    }
    const added = found.filter(
        (person, index) =>
            !people.some((existing) => sameAddress(existing.address, person.address)) &&
            found.findIndex((other) => sameAddress(other.address, person.address)) === index
    )
    return { added, rest: rest.join(', ') }
}

function withoutRepeats(people: readonly Person[], exclude: readonly string[]) {
    const seen = new Set(exclude.map((address) => address.toLowerCase()))
    return people.filter((person) => {
        const key = person.address.toLowerCase()
        if (seen.has(key)) return false
        seen.add(key)
        return true
    })
}

const named = (person: { name: string; address: string }) =>
    person.name ? `${person.name} <${person.address}>` : person.address

function personFor(sender: Sender, address: string): Person {
    return { name: sender.names[address] ?? sender.name, address }
}

function fromFor(sender: Sender, ownAddress: string) {
    return (
        sender.addresses.find((address) => address === ownAddress) ??
        sender.addresses[0] ??
        ownAddress
    )
}

function finished(content: Omit<DraftContent, 'text'>): DraftContent {
    const html = toMailHtml(content.html ?? '')
    return { ...content, html, text: mailText(html) }
}

export function newContent(input: {
    sender: Sender
    to?: Person[]
    subject?: string
    words?: string
}): DraftContent {
    const { sender } = input
    const from = sender.addresses[0] ?? ''
    return finished({
        from: personFor(sender, from),
        to: input.to ?? [],
        cc: [],
        bcc: [],
        subject: input.subject ?? '',
        html: `${input.words ? linesToHtml(input.words) : '<p></p>'}${signatureHtml(sender.signatures[from] ?? '')}`,
        context: { kind: 'new' },
        files: [],
    })
}

export function replyContent(input: {
    sender: Sender
    thread: ThreadSummary
    message: Message
    body: Body | undefined
    all: boolean
}): DraftContent {
    const { sender, thread, message, all } = input
    const from = fromFor(sender, thread.ownAddress)
    const sentByMe = message.direction === 'out'
    const own = new Set(sender.addresses.map(baseAddress))
    const notOwn = (person: Person) => !own.has(baseAddress(person.address))
    const to = valid(
        sentByMe ? message.to : message.replyTo.length > 0 ? message.replyTo : [message.from]
    )
    const others = all ? valid([...message.to, ...message.cc]).filter(notOwn) : []
    const quote = linesToHtml(textOf(message, input.body).trimEnd())
    return finished({
        from: personFor(sender, from),
        to: withoutRepeats(sentByMe ? to : to.filter(notOwn), []),
        cc: withoutRepeats(
            others,
            to.map((person) => person.address)
        ),
        bcc: [],
        subject: REPLY_PREFIX.test(message.subject) ? message.subject : `Re: ${message.subject}`,
        html: `<p></p>${signatureHtml(sender.signatures[from] ?? '')}<p></p><p>${escapeHtml(`On ${exactDate(message.date)}, ${named(message.from)} wrote:`)}</p><blockquote>${quote}</blockquote><p></p>`,
        context: { kind: 'reply', messageId: message.id },
        files: [],
    })
}

export function forwardContent(input: {
    sender: Sender
    thread: ThreadSummary
    message: Message
    body: Body | undefined
}): DraftContent {
    const { sender, thread, message } = input
    const from = fromFor(sender, thread.ownAddress)
    const header = [
        '---------- Forwarded message ----------',
        `From: ${named(message.from)}`,
        `Date: ${exactDate(message.date)}`,
        `Subject: ${message.subject}`,
        `To: ${message.to.map(named).join(', ')}`,
        ...(message.cc.length > 0 ? [`Cc: ${message.cc.map(named).join(', ')}`] : []),
    ].join('\n')
    return finished({
        from: personFor(sender, from),
        to: [],
        cc: [],
        bcc: [],
        subject: FORWARD_PREFIX.test(message.subject) ? message.subject : `Fwd: ${message.subject}`,
        html: `<p></p>${signatureHtml(sender.signatures[from] ?? '')}<p></p>${linesToHtml(header)}<p></p>${linesToHtml(textOf(message, input.body).trimEnd())}`,
        context: {
            kind: 'forward',
            messageId: message.id,
            attachmentIds: message.attachments
                .filter((attachment) => !attachment.inline)
                .map((attachment) => attachment.id),
        },
        files: [],
    })
}

export function switchFrom(
    content: DraftContent,
    sender: Sender,
    address: string
): Partial<DraftContent> {
    const old = signatureHtml(sender.signatures[content.from.address] ?? '')
    const next = signatureHtml(sender.signatures[address] ?? '')
    const from = personFor(sender, address)
    if (content.html === null || !old || !content.html.includes(old)) return { from }
    const html = content.html.replace(old, next)
    return { from, html, text: mailText(html) }
}

export function fromMailto(href: string) {
    const url = new URL(href)
    const list = (value: string | null) =>
        (value ?? '')
            .split(',')
            .map((address) => decodeURIComponent(address).trim())
            .filter(Boolean)
            .flatMap((address) => valid([{ name: '', address }]))
    return {
        to: list(url.pathname),
        cc: list(url.searchParams.get('cc')),
        subject: url.searchParams.get('subject') ?? '',
        words: url.searchParams.get('body') ?? '',
    }
}
