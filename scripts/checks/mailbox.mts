import { readFileSync } from 'node:fs'
import { draftListSchema, meSchema } from '@flaremail/worker/contract'
import { passwordKey } from '@flaremail/worker/password'
import type { Locator, Page } from 'playwright-core'
import * as z from 'zod/mini'
import { APP, eventually, MAIL } from './kit.mts'

const owner = z
    .object({ token: z.string() })
    .parse(JSON.parse(readFileSync('.workspace/mailbox/owner.json', 'utf8')))

export async function asOwner(method: string, route: string, body?: unknown): Promise<unknown> {
    const response = await fetch(`${MAIL}${route}`, {
        method,
        headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return response.status === 204 ? null : response.json()
}

const JSON_HEADERS = { 'content-type': 'application/json' }
const sessionSchema = z.object({ userId: z.string(), token: z.string() })

export async function passwordParamsOf(username: string) {
    const response = await fetch(`${MAIL}/v1/login/params`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ username }),
    })
    return z.object({ salt: z.string(), rounds: z.number() }).parse(await response.json())
}

async function startSession(route: string, body: object) {
    const response = await fetch(`${MAIL}${route}`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ ...body, name: 'Check', platform: 'web', mode: 'token' }),
    })
    if (!response.ok) return { status: response.status, userId: null }
    const { userId, token } = sessionSchema.parse(await response.json())
    await fetch(`${MAIL}/v1/session`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}` },
    })
    return { status: response.status, userId }
}

export async function logIn(username: string, password: string) {
    const key = await passwordKey({ password, ...(await passwordParamsOf(username)) })
    return (await startSession('/v1/login', { username, key })).status
}

export const joinWith = async (code: string) => (await startSession('/v1/session', { code })).userId

const onOurHost = new URL(APP).pathname.startsWith('/u/')

export const FILES_AT = onOurHost ? MAIL : ''
export const FILES_ORIGIN = onOurHost ? MAIL : new URL(APP).origin

const pairLink = (code: string) =>
    onOurHost ? `${new URL(APP).origin}/pair#${new URL(MAIL).host}/${code}` : `${APP}/pair#${code}`

export async function newLink() {
    const { code } = z
        .object({ code: z.string() })
        .parse(await asOwner('POST', '/v1/codes', { kind: 'link' }))
    return pairLink(code)
}

export async function newMember(input: { name: string; username: string; addresses: string[] }) {
    const { id } = z
        .object({ id: z.string() })
        .parse(await asOwner('POST', '/v1/people', { ...input, role: 'member' }))
    const { code } = z
        .object({ code: z.string() })
        .parse(await asOwner('POST', '/v1/codes', { kind: 'invite', userId: id }))
    return { id, link: pairLink(code) }
}

export async function acceptInvitation(page: Page, link: string) {
    await page.goto(link)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByLabel('New password').fill('member password')
    await page.getByRole('button', { name: 'Save password' }).click()
    await page.getByRole('heading', { name: 'Choose a password' }).waitFor({ state: 'hidden' })
}

export async function ownerAsAuthor() {
    const me = meSchema.parse(await asOwner('GET', '/v1/me'))
    const name = me.name.trim() || me.username
    return name ? `Shared by ${name}` : 'Shared'
}

export async function signIn(page: Page) {
    await page.goto(await newLink())
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(`${APP}/inbox`)
    await rowsOf(page).first().waitFor()
}

export function sidebar(page: Page) {
    return page.getByRole('navigation', { name: 'Mail' })
}

export function rowsOf(page: Page) {
    return page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')
}

const handledSchema = z.object({
    rejectReason: z.optional(z.string()),
    forwards: z.array(z.object({ recipient: z.string() })),
})

// Delivers a message as Email Routing would. The local runtime answers with what the Worker did,
// and this returns where the Worker forwarded a copy.
export async function deliver(input: { from: string; to: string; subject: string }) {
    const raw = [
        `From: <${input.from}>`,
        `To: <${input.to}>`,
        `Subject: ${input.subject}`,
        `Message-ID: <${crypto.randomUUID()}@check.test>`,
        `Date: ${new Date().toUTCString()}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Sent by a check.',
    ].join('\r\n')
    const url = `${MAIL}/cdn-cgi/handler/email?format=json&from=${encodeURIComponent(input.from)}&to=${encodeURIComponent(input.to)}`
    const response = await fetch(url, { method: 'POST', body: raw })
    const handled = handledSchema.safeParse(await response.json().catch(() => null))
    if (!(response.ok && handled.success) || handled.data.rejectReason !== undefined) {
        throw new Error(`Delivery failed with ${response.status}`)
    }
    return handled.data.forwards.map((forward) => forward.recipient)
}

export async function deliverRaw(from: string, to: string, raw: Uint8Array) {
    const url = `${MAIL}/cdn-cgi/handler/email?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    const response = await fetch(url, { method: 'POST', body: new Uint8Array(raw) })
    if (!response.ok) throw new Error(`Delivery failed with ${response.status}`)
}

export async function drafts() {
    return draftListSchema.parse(await asOwner('GET', '/v1/drafts')).drafts
}

const sentSchema = z.object({
    subject: z.string(),
    messageId: z.string(),
    to: z.array(z.string()),
    cc: z.optional(z.array(z.string())),
    headers: z.optional(z.record(z.string(), z.string())),
    text: z.optional(z.string()),
    html: z.optional(z.string()),
    attachments: z.array(
        z.object({
            filename: z.string(),
            contentType: z.string(),
            disposition: z.string(),
            size: z.number(),
        })
    ),
})
const sentListSchema = z.object({
    result: z.array(z.object({ subject: z.string(), messageId: z.string() })),
})
export type Sent = z.infer<typeof sentSchema>

export async function sentWith(subject: string) {
    const list = sentListSchema.parse(
        await (await fetch(`${MAIL}/cdn-cgi/explorer/api/local/email/sending?per_page=100`)).json()
    )
    const found = list.result.filter((mail) => mail.subject === subject)
    const first = found[0]
    if (!first) return { count: 0, mail: null }
    const detail = await fetch(
        `${MAIL}/cdn-cgi/explorer/api/local/email/sending?email_id=${encodeURIComponent(first.messageId)}`
    )
    return {
        count: found.length,
        mail: z.object({ result: sentSchema }).parse(await detail.json()).result,
    }
}

export async function sentOnce(subject: string, within = 15_000): Promise<Sent | null> {
    let mail: Sent | null = null
    await eventually(async () => {
        mail = (await sentWith(subject)).mail
        return mail !== null
    }, within)
    return mail
}

export function composeWindow(page: Page) {
    return page.getByRole('dialog').last()
}

const TEXT_END = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End'

export async function startNew(page: Page, input: { to: string; subject: string }) {
    await page.getByRole('button', { name: 'Compose' }).click()
    const window = composeWindow(page)
    await window.getByRole('combobox', { name: 'To' }).fill(input.to)
    await window.getByRole('combobox', { name: 'To' }).press('Enter')
    await window.getByRole('textbox', { name: 'Subject' }).fill(input.subject)
    return window
}

export async function typeAtEnd(page: Page, editor: Locator, words: string) {
    await editor.click()
    await page.keyboard.press(TEXT_END)
    await page.keyboard.type(words)
}
