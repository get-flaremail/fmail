import { Buffer } from 'node:buffer'
import { buildCorpus, ME } from './corpus.ts'

export const SECOND_ADDRESS = 'hello@example.test'

const FIRST =
    'Ada Ben Chloé Dmitri Elif Femi Grace Hiro Ines Jonas Kavya Liam Maya Noor Oscar Priya Quinn Rosa Sven Tariq'.split(
        ' '
    )
const LAST = 'Okafor Lindqvist Moreau Tanaka Silva Nguyen Kowalski Haddad Fischer Reyes'.split(' ')
const SERVICES = [
    { name: 'Acme Cloud', address: 'billing@acme.test' },
    { name: 'Daily Digest', address: 'news@digest.test' },
    { name: 'Trailhead Outdoors', address: 'hello@trailhead.test' },
    { name: 'City Library', address: 'notices@library.test' },
    { name: 'Ferry Tickets', address: 'tickets@ferry.test' },
]
const TOPICS = [
    'Quarterly report',
    'Lunch on Friday?',
    'Your invoice is ready',
    'Trip itinerary',
    'Design review notes',
    'The contract draft',
    'Photos from the weekend',
    'Weekly digest',
    'Your order has shipped',
    'Meeting moved to 3 pm',
    'Question about the API',
    'Book club picks',
    'Flat viewing on Saturday',
    'Feedback on the proposal',
    'Renewal reminder',
]
const WORDS =
    'the plan team week budget draft call notes review idea time project later today schedule numbers feedback version garden coffee meeting design launch window ticket travel weekend summary agenda'.split(
        ' '
    )
const NOT_ADDRESS = /[^\w.@-]/gu

function mulberry32(seed: number) {
    let state = seed
    return () => {
        state = (state + 0x6d_2b_79_f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
    }
}

interface Seed {
    id: string
    from: { name: string; address: string }
    to: string
    subject: string
    html: boolean
    inReplyTo: string | null
}

export interface Delivery {
    from: string
    to: string
    raw: Buffer
}

export function generatedMail(count: number): Delivery[] {
    const random = mulberry32(42)
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T
    const sentence = () => {
        const text = Array.from({ length: 6 + Math.floor(random() * 12) }, () => pick(WORDS)).join(
            ' '
        )
        return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`
    }
    const paragraphs = (length: number) =>
        Array.from({ length }, () =>
            Array.from({ length: 2 + Math.floor(random() * 4) }, sentence).join(' ')
        )
    const person = () => {
        const first = pick(FIRST)
        const last = pick(LAST)
        return {
            name: `${first} ${last}`,
            address: `${first}.${last}@people.test`
                .toLowerCase()
                .normalize('NFKD')
                .replace(NOT_ADDRESS, ''),
        }
    }
    const raw = (seed: Seed) => {
        const body = paragraphs(1 + Math.floor(random() * 4))
        const headers = [
            `From: ${seed.from.name} <${seed.from.address}>`,
            `To: <${seed.to}>`,
            `Subject: ${seed.inReplyTo ? 'Re: ' : ''}${seed.subject}`,
            `Message-ID: <${seed.id}@seed.test>`,
            'Date: Wed, 09 Dec 2026 12:00:00 +0000',
            'MIME-Version: 1.0',
            `Content-Type: text/${seed.html ? 'html' : 'plain'}; charset=utf-8`,
            ...(seed.inReplyTo
                ? [
                      `In-Reply-To: <${seed.inReplyTo}@seed.test>`,
                      `References: <${seed.inReplyTo}@seed.test>`,
                  ]
                : []),
        ]
        const content = seed.html
            ? `<table width="600" style="background:#ffffff;color:#222222;font-family:Helvetica"><tr><td style="padding:24px"><h2 style="color:#0b5cad">${seed.subject}</h2>${body.map((text) => `<p>${text}</p>`).join('')}<p><a href="https://example.com/read">Read more</a></p></td></tr></table>`
            : `${body.join('\r\n\r\n')}\r\n\r\n${seed.from.name.split(' ')[0]}\r\n`
        return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${content}`, 'utf8')
    }

    const firsts: Seed[] = []
    const replies: Seed[] = []
    for (let index = 0; index < count; index++) {
        const service = random() < 0.3 ? pick(SERVICES) : null
        const first: Seed = {
            id: `seed-${index}`,
            from: service ?? person(),
            to: random() < 0.15 ? SECOND_ADDRESS : ME,
            subject: `${pick(TOPICS)} #${index}`,
            html: service !== null || random() < 0.2,
            inReplyTo: null,
        }
        firsts.push(first)
        if (service === null && random() < 0.15) {
            for (let reply = 1; reply <= 1 + Math.floor(random() * 3); reply++) {
                replies.push({
                    ...first,
                    id: `seed-${index}-${reply}`,
                    from: person(),
                    html: false,
                    inReplyTo: first.id,
                })
            }
        }
    }
    return [...firsts, ...replies].map((seed) => ({
        from: seed.from.address,
        to: seed.to,
        raw: raw(seed),
    }))
}

async function deliver(base: string, delivery: Delivery) {
    const url = `${base}/cdn-cgi/handler/email?from=${encodeURIComponent(delivery.from)}&to=${encodeURIComponent(delivery.to)}`
    const response = await fetch(url, { method: 'POST', body: new Uint8Array(delivery.raw) })
    if (!response.ok)
        throw new Error(`Delivery failed with ${response.status}: ${await response.text()}`)
}

export async function seedMailbox(input: {
    base: string
    token: string
    count: number
    onProgress?: (done: number, total: number) => void
}) {
    for (const address of [ME, SECOND_ADDRESS]) {
        // biome-ignore lint/performance/noAwaitInLoops: two requests
        const response = await fetch(`${input.base}/v1/addresses`, {
            method: 'POST',
            body: JSON.stringify({ address }),
            headers: { authorization: `Bearer ${input.token}`, 'content-type': 'application/json' },
        })
        if (!response.ok) throw new Error(`Adding ${address} failed with ${response.status}`)
    }
    for (const message of buildCorpus()) {
        // biome-ignore lint/performance/noAwaitInLoops: the corpus arrives in its order
        await deliver(input.base, { from: message.from, to: ME, raw: message.raw })
    }
    const mail = generatedMail(input.count)
    let next = 0
    let done = 0
    await Promise.all(
        Array.from({ length: 8 }, async () => {
            while (next < mail.length) {
                const delivery = mail[next++] as Delivery
                await deliver(input.base, delivery)
                done += 1
                input.onProgress?.(done, mail.length)
            }
        })
    )
    return { delivered: mail.length + buildCorpus().length }
}
