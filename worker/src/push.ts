import * as z from 'zod/mini'
import { baseAddress } from '../shared/contract.ts'
import { isListed, LISTED } from './addresses.ts'

const TIMEOUT_MS = 4000
const MAX_TITLE = 200
const MAX_TEXT = 2000

const ticketsSchema = z.object({
    data: z.array(
        z.object({
            status: z.string(),
            details: z.optional(z.object({ error: z.optional(z.string()) })),
        })
    ),
})

type PushDevice = {
    id: string
    user_id: string
    role: 'owner' | 'member'
    platform: string
    push_token: string
    push_preview: number
    push_excerpt: number
}

type NewMail = {
    thread_id: number
    envelope_to: string
    from_name: string
    from_address: string
    subject: string
    snippet: string
}

// At most `max` UTF-16 units, as the services count them, without splitting a character
function clip(text: string, max: number) {
    if (text.length <= max) return text
    let clipped = ''
    for (const character of text) {
        if (clipped.length + character.length >= max) break
        clipped += character
    }
    return `${clipped}…`
}

function badgeOf(sql: SqlStorage, device: PushDevice) {
    const own =
        device.role === 'owner'
            ? `AND ${LISTED}`
            : 'AND own_address IN (SELECT address FROM user_addresses WHERE user_id = ?)'
    return sql
        .exec<{ badge: number }>(
            `SELECT COUNT(*) AS badge FROM threads WHERE mailbox = 'inbox' AND unread_count > 0 ${own}`,
            ...(device.role === 'owner' ? [] : [device.user_id])
        )
        .one().badge
}

function contentOf(mail: NewMail, phone: readonly PushDevice[]) {
    if (!phone.every((device) => device.push_preview === 1)) return { title: 'New mail' }
    const title = clip(mail.from_name || mail.from_address, MAX_TITLE)
    const subject = mail.subject || '(no subject)'
    const excerpt = phone.every((device) => device.push_excerpt === 1) ? mail.snippet : ''
    if (!excerpt) return { title, body: clip(subject, MAX_TEXT) }
    // Android shows a subtitle in small type beside the app's name, so there the subject starts the
    // text
    if (phone.some((device) => device.platform === 'android')) {
        return { title, body: clip(`${subject}\n${excerpt}`, MAX_TEXT) }
    }
    return { title, subtitle: clip(subject, MAX_TITLE), body: clip(excerpt, MAX_TEXT) }
}

export async function notifyNewMail(
    sql: SqlStorage,
    messageId: number,
    pushUrl: string | undefined
) {
    if (!pushUrl) return
    const [mail] = sql
        .exec<NewMail>(
            `SELECT thread_id, envelope_to, from_name, from_address, subject, snippet
             FROM messages WHERE id = ?`,
            messageId
        )
        .toArray()
    if (!(mail && isListed(sql, mail.envelope_to))) return
    const devices = sql
        .exec<PushDevice>(
            `SELECT devices.id, devices.user_id, users.role, devices.platform, devices.push_token,
                devices.push_preview, devices.push_excerpt
             FROM devices JOIN users ON users.id = devices.user_id
             WHERE devices.push_token IS NOT NULL AND (users.role = 'owner' OR EXISTS (
                SELECT 1 FROM user_addresses
                WHERE user_addresses.user_id = users.id AND user_addresses.address = ?))`,
            baseAddress(mail.envelope_to)
        )
        .toArray()
    if (devices.length === 0) return
    const badges = new Map<string, number>()
    for (const device of devices) {
        if (!badges.has(device.user_id)) badges.set(device.user_id, badgeOf(sql, device))
    }
    const phones = new Map<string, PushDevice[]>()
    for (const device of devices) {
        phones.set(device.push_token, [...(phones.get(device.push_token) ?? []), device])
    }
    const messages = [...phones].flatMap(([handle, phone]) => {
        const [first] = phone
        if (!first) return []
        const counts = phone.map((device) => [device.id, badges.get(device.user_id) ?? 0] as const)
        return [
            {
                to: handle,
                ...contentOf(mail, phone),
                data: {
                    threadId: String(mail.thread_id),
                    device: first.id,
                    devices: phone.map((device) => device.id),
                    counts: Object.fromEntries(counts),
                },
                badge: Math.max(...counts.map(([, count]) => count)),
                mutableContent: true,
                sound: 'default',
                priority: 'high',
            },
        ]
    })
    const response = await fetch(new URL('/v1/send', pushUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(messages),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return
    const tickets = ticketsSchema.safeParse(await response.json())
    if (!tickets.success) return
    // the tickets come in the order of the messages
    tickets.data.data.forEach((ticket, index) => {
        const handle = messages[index]?.to
        if (handle && ticket.details?.error === 'DeviceNotRegistered') {
            sql.exec('UPDATE devices SET push_token = NULL WHERE push_token = ?', handle)
        }
    })
}
