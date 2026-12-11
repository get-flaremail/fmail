import { type Address, addressParser, decodeWords, type Header } from 'postal-mime'
import { type AuthResults, baseAddress } from '../shared/contract.ts'
import { sha256Hex } from './signing.ts'

export interface StoredPerson {
    name: string
    address: string
}

const MAX_HEADER_VALUE_BYTES = 2048
const ANGLE_BRACKETS = /^<|>$/gu
const MESSAGE_ID = /<[^<>\s]+>/gu
const BARE_MESSAGE_ID = /^[^\s<>]+@[^\s<>]+$/u
const INVISIBLE = /[­͏؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁤ㅤ﻿ﾠ]/gu
const AUTOMATED_SENDER =
    /(^|[.+_-])(no-?reply|do-?not-?reply|mailer-daemon|bounces?|notifications?)([.+_-]|@)/iu

function mailboxesOf(entry: Address) {
    return entry.group === undefined ? [entry] : entry.group
}

export function parsePeople(value: string | null): StoredPerson[] {
    if (!value) return []
    return addressParser(value, { flatten: true })
        .flatMap(mailboxesOf)
        .filter((mailbox) => mailbox.address.includes('@'))
        .map((mailbox) => ({ name: mailbox.name.trim(), address: mailbox.address.trim() }))
}

export function normalizeAddress(address: string) {
    return address.trim().toLowerCase()
}

export function isAutomatedSender(address: string) {
    return AUTOMATED_SENDER.test(address)
}

export function decodeSubject(value: string | null) {
    return decodeWords(value ?? '')
        .replace(/\s+/gu, ' ')
        .trim()
}

export function messageIdsIn(value: string | null) {
    return value?.match(MESSAGE_ID) ?? []
}

export function normalizeMessageId(value: string | null) {
    const [first] = messageIdsIn(value)
    if (first) return first
    const bare = value?.trim() ?? ''
    return BARE_MESSAGE_ID.test(bare) ? `<${bare}>` : null
}

export function messageKey(messageId: string, ownAddress: string) {
    return `id:${messageId}|${ownAddress}`
}

export function dedupeKey(input: {
    messageId: string | null
    from: string | null
    date: string | null
    subject: string | null
    envelopeTo: string
}) {
    const ownAddress = baseAddress(input.envelopeTo)
    const messageId = normalizeMessageId(input.messageId)
    if (messageId) return messageKey(messageId, ownAddress)
    return `nomid:${input.from ?? ''}|${input.date ?? ''}|${input.subject ?? ''}|${ownAddress}`
}

export async function rawFileKey(dedupeKey: string, raw: Uint8Array) {
    return `raw/${await sha256Hex(dedupeKey)}/${await sha256Hex(raw)}.eml`
}

const encoder = new TextEncoder()

function byteLength(value: string) {
    return encoder.encode(value).length
}

// Keeps the first id and the newest ones, as RFC 5322 suggests when a list is too long.
export function threadingHeaders(parent: { messageId: string | null; refs: string | null }) {
    const { messageId } = parent
    if (!messageId || byteLength(messageId) > MAX_HEADER_VALUE_BYTES) return null
    const ids = [...new Set([...messageIdsIn(parent.refs), messageId])]
    while (ids.length > 2 && byteLength(ids.join(' ')) > MAX_HEADER_VALUE_BYTES) ids.splice(1, 1)
    const references = ids.join(' ')
    return {
        'In-Reply-To': messageId,
        References: byteLength(references) > MAX_HEADER_VALUE_BYTES ? messageId : references,
    }
}

function verdict(header: string, method: string) {
    const verdicts = [...header.matchAll(new RegExp(`(?:^|[\\s;])${method}=([a-z]+)`, 'gi'))].map(
        (match) => (match[1] ?? '').toLowerCase()
    )
    if (verdicts.length === 0) return null
    return verdicts.includes('pass') ? 'pass' : (verdicts[0] ?? null)
}

// Cloudflare adds its own header above any that the sender wrote, so only the first one counts.
export function authResultsOf(headers: readonly Header[]): AuthResults | null {
    const header = headers.find(
        (entry) =>
            entry.key === 'authentication-results' &&
            entry.value.trim().startsWith('mx.cloudflare.net')
    )
    if (!header) return null
    return {
        spf: verdict(header.value, 'spf'),
        dkim: verdict(header.value, 'dkim'),
        dmarc: verdict(header.value, 'dmarc'),
    }
}

const REPLY_HEADER = /^(On .{1,300} wrote:|-{2,}\s*Original Message\s*-{2,}|_{10,})$/iu

function unquotedLines(text: string) {
    const lines: string[] = []
    for (const line of text.replace(INVISIBLE, '').split('\n')) {
        const trimmed = line.trim()
        if (REPLY_HEADER.test(trimmed)) break
        if (!trimmed.startsWith('>')) lines.push(trimmed)
    }
    return lines
}

export function snippetOf(text: string) {
    return unquotedLines(text).join(' ').replace(/\s+/gu, ' ').trim().slice(0, 200)
}

const MAX_SEARCH_TEXT = 16 * 1024

export function searchTextOf(text: string) {
    return unquotedLines(text).join('\n').replace(/\s+/gu, ' ').slice(0, MAX_SEARCH_TEXT)
}

export function peopleText(people: readonly StoredPerson[]) {
    return people.map((person) => `${person.name} ${person.address}`).join(' ')
}

export function mergeParticipants(
    current: readonly { name: string; address: string; me: boolean }[],
    next: { name: string; address: string; me: boolean }
) {
    const key = normalizeAddress(next.address)
    const existing = current.find((participant) => normalizeAddress(participant.address) === key)
    if (!existing) return [...current, next].slice(-10)
    return current.map((participant) =>
        participant === existing && next.name ? { ...participant, name: next.name } : participant
    )
}

const EXTENSIONS: Record<string, string> = {
    'application/pdf': '.pdf',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'text/calendar': '.ics',
    'text/plain': '.txt',
    'text/html': '.html',
    'message/rfc822': '.eml',
    'application/zip': '.zip',
}

export function fallbackFilename(mimeType: string, index: number) {
    return `attachment-${index + 1}${EXTENSIONS[mimeType] ?? ''}`
}

export function normalizeContentId(value: string | undefined) {
    if (!value) return null
    let decoded = value
    try {
        decoded = decodeURIComponent(value)
    } catch {}
    return decoded.trim().replace(ANGLE_BRACKETS, '').toLowerCase() || null
}

export function contentDisposition(filename: string) {
    return `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
}
