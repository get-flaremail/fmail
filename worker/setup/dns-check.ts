import type { DnsRecord, RequiredRecord } from './cloudflare/api.ts'

export type RecordState = 'ok' | 'missing' | 'different'

export interface RecordCheck {
    record: RequiredRecord
    state: RecordState
}

const QUOTED = /"((?:[^"\\]|\\.)*)"/gu
const SPACES = /\s+/gu
const TRAILING_DOT = /\.$/u

// A long TXT record is stored as several quoted strings, which join without a space
function bare(value: string) {
    const chunks = [...value.matchAll(QUOTED)].map((match) => match[1] ?? '')
    const text = chunks.length > 0 ? chunks.join('') : value
    return text.replace(SPACES, ' ').trim().toLowerCase()
}
const host = (value: string) => value.toLowerCase().replace(TRAILING_DOT, '')
const includes = (spf: string) =>
    bare(spf)
        .split(' ')
        .filter((term) => term.startsWith('include:'))

export function checkRecords(
    required: readonly RequiredRecord[],
    actual: readonly DnsRecord[]
): RecordCheck[] {
    return required.map((record) => {
        const same = actual.filter(
            (candidate) =>
                candidate.type === record.type && host(candidate.name) === host(record.name)
        )
        const content = bare(record.content)
        if (record.type === 'MX') {
            const found = same.some((candidate) => host(candidate.content) === host(record.content))
            let state: RecordState = 'missing'
            if (found) state = 'ok'
            else if (same.length > 0) state = 'different'
            return { record, state }
        }
        const kind = content.split(';')[0]?.split(' ')[0] ?? ''
        const peers = same.filter((candidate) => bare(candidate.content).startsWith(kind))
        if (peers.length === 0) return { record, state: 'missing' }
        const ok = peers.some((candidate) => {
            const value = bare(candidate.content)
            if (kind === 'v=spf1')
                return includes(content).every((term) => includes(value).includes(term))
            if (kind === 'v=dmarc1') return true
            return value === content
        })
        return { record, state: ok ? 'ok' : 'different' }
    })
}
