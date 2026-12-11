import { SIGNATURE_LINE } from '../shared/contract.ts'
import { listedAddresses } from './addresses.ts'
import { readCounter, setCounter } from './db.ts'
import { dedupeKey, rawFileKey } from './mime.ts'
import { receive } from './receive.ts'

const NO_REPLY_ADDRESS = 'noreply@flaremail.app'

const isNewMailbox = (sql: SqlStorage) => listedAddresses(sql).length === 0

export function welcomeIsDue(sql: SqlStorage) {
    return isNewMailbox(sql) && readCounter(sql, 'welcomed_at') === 0
}

function welcomeMail(address: string, now: number) {
    const fields = {
        messageId: `<welcome@${address.slice(address.lastIndexOf('@') + 1)}>`,
        from: `FlareMail <${NO_REPLY_ADDRESS}>`,
        to: address,
        subject: 'Welcome to FlareMail',
        date: new Date(now).toUTCString(),
    }
    const text = [
        `Mail for ${address} now comes to this inbox.`,
        'Your messages are stored in R2, and your mailbox in a Durable Object, both in your own Cloudflare account.',
        `Mail that you write from this address is signed “${SIGNATURE_LINE}”. To change that, or to add another address, open Settings, then Addresses.`,
    ].join('\r\n\r\n')
    const raw = [
        `From: ${fields.from}`,
        `To: ${fields.to}`,
        `Subject: ${fields.subject}`,
        `Date: ${fields.date}`,
        `Message-ID: ${fields.messageId}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: 8bit',
        '',
        text,
        '',
    ].join('\r\n')
    return { fields, raw: new TextEncoder().encode(raw) }
}

export async function placeWelcome(input: {
    storage: DurableObjectStorage
    blobs: R2Bucket
    wake: () => Promise<void>
    address: string
    now: number
}) {
    const { storage, address, now } = input
    const { fields, raw } = welcomeMail(address, now)
    const key = dedupeKey({ ...fields, envelopeTo: address })
    const rawKey = await rawFileKey(key, raw)
    try {
        await input.blobs.put(rawKey, raw, { httpMetadata: { contentType: 'message/rfc822' } })
    } catch (error) {
        console.error({ event: 'welcome_failed', error: String(error) })
        return
    }
    storage.transactionSync(() => {
        receive(
            storage.sql,
            {
                ...fields,
                dedupeKey: key,
                rawKey,
                size: raw.byteLength,
                envelopeFrom: NO_REPLY_ADDRESS,
                envelopeTo: address,
                inReplyTo: null,
                references: null,
                cc: null,
                replyTo: null,
                listUnsubscribe: null,
            },
            now
        )
        setCounter(storage.sql, 'welcomed_at', now)
    })
    await input.wake()
}
