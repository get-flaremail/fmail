import { readFileSync } from 'node:fs'
import type { Page } from 'playwright-core'
import * as z from 'zod/mini'
import { APP, FAKE, tabUntil, type withBrowser } from './kit.mts'

export const API = `${FAKE}/client/v4`
export const ACCOUNT = 'a'.repeat(32)
export const ZONE = 'b'.repeat(32)
export const TOKEN = 'good-token-0123456789abcdefghij'
export const ONE_DOMAIN_TOKEN = 'one-domain-token-0123456789abcdef'
export const WAIT = { timeout: 180_000 }

export async function control(path: string, method = 'GET'): Promise<unknown> {
    return (await fetch(`${FAKE}/__fake/${path}`, { method })).json()
}

const workersSchema = z.array(
    z.object({ name: z.string(), bucket: z.nullable(z.string()), url: z.nullable(z.string()) })
)

export const workers = async () => workersSchema.parse(await control('workers'))

export async function mailboxWorker() {
    const [worker] = await workers()
    if (!worker) throw new Error('The stand-in has no Worker')
    return worker
}

export async function mailboxUrl() {
    const { url } = await mailboxWorker()
    if (!url) throw new Error('The account has no workers.dev name')
    return url
}

export async function health() {
    try {
        const answer: unknown = await (await fetch(`${await mailboxUrl()}/v1/health`)).json()
        return {
            version: Reflect.get(Object(answer), 'version'),
            web: Reflect.get(Object(answer), 'web'),
        }
    } catch {
        return null
    }
}

const release: unknown = JSON.parse(readFileSync('setup/public/release/release.json', 'utf8'))
export const releaseId = Reflect.get(Object(release), 'id')

export async function newContext(
    browser: Parameters<Parameters<typeof withBrowser>[0]>[0],
    problems: string[]
) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 1000 } })
    context.on('weberror', (error) => problems.push(error.error().message))
    return context
}

export const FIRST_OWNER = { username: 'lumen', password: 'lumen owner password' }

export async function chooseFirstPassword(mail: Page) {
    await mail.getByRole('textbox', { name: 'Username' }).fill(FIRST_OWNER.username)
    await mail.getByLabel('New password').fill(FIRST_OWNER.password)
    await mail.getByRole('button', { name: 'Save password' }).click()
}

export async function enterToken(page: Page) {
    await page.goto(APP)
    if (!(await tabUntil(page, page.getByRole('textbox', { name: 'API token' })))) {
        throw new Error('Tab does not reach the token field')
    }
    await page.keyboard.type(TOKEN)
    await page.keyboard.press('Enter')
}

export async function chooseDomain(page: Page) {
    await page.getByRole('heading', { name: 'Choose the domain' }).waitFor(WAIT)
    const steps = [
        page.getByRole('radio', { name: 'lumen.test' }),
        page.getByRole('button', { name: 'Continue' }),
    ]
    for (const [index, step] of steps.entries()) {
        // biome-ignore lint/performance/noAwaitInLoops: the fields come in order
        if (!(await tabUntil(page, step))) throw new Error(`Tab does not reach step ${index + 1}`)
        await page.keyboard.press(index === 0 ? 'Space' : 'Enter')
    }
}

export function mailboxReady(page: Page) {
    return page
        .getByRole('heading', { name: 'Your mailbox is ready' })
        .waitFor(WAIT)
        .then(
            () => true,
            () => false
        )
}
