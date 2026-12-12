// Usage: npm run dev, then node scripts/checks/screens.mts mail
//        npm run dev:offline, then node scripts/checks/screens.mts setup
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { labelListSchema, statusSchema, threadPageSchema } from '@flaremail/worker/contract'
import type { Browser, BrowserContext, Locator, Page, Route } from 'playwright-core'
import { APP, check, FAKE, finish, withBrowser } from './kit.mts'

const WIDTHS = [
    { width: 1280, height: 800 },
    { width: 900, height: 800 },
    { width: 390, height: 844 },
] as const
const THEMES = ['light', 'dark'] as const
const NARROW = WIDTHS.filter((size) => size.width < 1024)
const ANY_TEXT = /./u

const app = process.argv[2]
if (app !== 'mail' && app !== 'setup') throw new Error('Name the app: mail or setup')
const FOLDER = path.join('.workspace', 'screens', app)
rmSync(FOLDER, { recursive: true, force: true })
mkdirSync(path.join(FOLDER, 'sheets'), { recursive: true })

const shots: { screen: string; files: string[] }[] = []
const problems: string[] = []

function overflowing() {
    const width = document.documentElement.clientWidth
    const scrolls = (element: Element) => {
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent)
            if (['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX)) return true
        }
        return false
    }
    return [...document.querySelectorAll('body *')]
        .filter((element) => {
            const box = element.getBoundingClientRect()
            return box.width > 1 && box.height > 1 && box.right > width + 1 && !scrolls(element)
        })
        .slice(0, 3)
        .map(
            (element) =>
                `${element.tagName.toLowerCase()} ${element.textContent?.trim().slice(0, 40) ?? ''}`
        )
}

async function shoot(
    page: Page,
    screen: string,
    {
        sizes = WIDTHS,
        section,
    }: { sizes?: readonly { width: number; height: number }[]; section?: Locator } = {}
) {
    const files: string[] = []
    for (const size of sizes) {
        // biome-ignore lint/performance/noAwaitInLoops: one picture at a time
        await page.setViewportSize(size)
        await section?.evaluate((node) => node.scrollIntoView())
        for (const theme of THEMES) {
            await page.emulateMedia({ colorScheme: theme })
            await page.waitForTimeout(150)
            const wide = await page.evaluate(overflowing)
            check(`${screen} fits ${size.width} px in the ${theme} theme`, wide.length === 0, wide)
            const file = path.join(FOLDER, `${screen}-${size.width}-${theme}.png`)
            await page.screenshot({ path: file })
            files.push(file)
        }
    }
    shots.push({ screen, files })
    await page.setViewportSize(WIDTHS[0])
    await page.emulateMedia({ colorScheme: 'light' })
}

async function sheets(browser: Browser) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
    for (const { screen, files } of shots) {
        const images = files
            .map(
                (file) =>
                    `<img src="data:image/png;base64,${readFileSync(file).toString('base64')}">`
            )
            .join('')
        // biome-ignore lint/performance/noAwaitInLoops: one sheet at a time
        await page.setContent(
            `<body style="margin:0;padding:12px;background:#777;font:14px system-ui">
            <p style="margin:0 0 8px;color:white">${screen}</p>
            <div style="display:grid;grid-template-rows:repeat(${THEMES.length},max-content);grid-auto-flow:column;gap:8px;justify-content:start">
            ${images}</div>
            <style>img{height:380px;border:1px solid #444}</style></body>`
        )
        await page.screenshot({
            path: path.join(FOLDER, 'sheets', `${screen}.png`),
            fullPage: true,
        })
    }
    await page.close()
}

function watch(context: BrowserContext) {
    context.on('weberror', (error) => problems.push(error.error().message))
}

async function mailScreens(browser: Browser) {
    const { asOwner, signIn } = await import('./mailbox.mts')
    const threads = threadPageSchema.parse(await asOwner('GET', '/v1/threads?view=inbox')).threads
    const conversation = threads.find((thread) => thread.messageCount > 1) ?? threads[0]
    const label = labelListSchema.parse(await asOwner('GET', '/v1/labels')).labels[0]
    if (!conversation) throw new Error('The inbox is empty')

    const stranger = await browser.newContext()
    watch(stranger)
    const outside = await stranger.newPage()
    await outside.goto(`${APP}/inbox`)
    await outside.getByRole('heading').first().waitFor()
    await shoot(outside, 'signed-out')
    await stranger.close()

    const context = await browser.newContext()
    watch(context)
    const page = await context.newPage()
    await signIn(page)
    const rows = page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')

    const visit = async (screen: string, url: string, ready: () => Promise<unknown>) => {
        await page.goto(`${APP}${url}`)
        await ready()
        await shoot(page, screen)
    }
    await visit('inbox', '/inbox', () => rows.first().waitFor())
    await rows.first().getByRole('checkbox').check()
    await shoot(page, 'inbox-selected')
    await visit('conversation', `/inbox/${conversation.id}`, () =>
        page.getByRole('toolbar', { name: 'Actions on this conversation' }).waitFor()
    )
    await visit('missing-conversation', '/inbox/999999999', () => page.getByRole('alert').waitFor())
    for (const view of ['starred', 'sent', 'archive', 'other', 'trash'] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: one screen at a time
        await visit(view, `/${view}`, () =>
            page.getByRole('main').getByText(ANY_TEXT).first().waitFor()
        )
    }
    await visit('drafts', '/drafts', () =>
        page.getByRole('main').getByText(ANY_TEXT).first().waitFor()
    )
    if (label) {
        await visit('label', `/label/${label.id}`, () =>
            page.getByRole('main').getByText(ANY_TEXT).first().waitFor()
        )
    }
    await visit('search', '/search?q=the', () => rows.first().waitFor())
    await visit('search-nothing', '/search?q=qqqzzzxxx', () =>
        page.getByText('No conversations match').waitFor()
    )
    for (const section of ['general', 'addresses', 'devices', 'people', 'webhooks']) {
        // biome-ignore lint/performance/noAwaitInLoops: one screen at a time
        await visit(`settings-${section}`, `/settings/${section}`, () =>
            page.getByRole('main').getByRole('heading').first().waitFor()
        )
    }

    await page.goto(`${APP}/inbox`)
    await rows.first().waitFor()
    await page.keyboard.press('?')
    await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor()
    await shoot(page, 'shortcuts')
    await page.keyboard.press('Escape')
    await page.keyboard.press('c')
    const composer = page.getByRole('dialog', { name: 'New message' })
    await composer.waitFor()
    await shoot(page, 'compose')
    await composer.getByRole('button', { name: 'Save and close' }).click()
    await page.goto(
        `${APP}/search?q=${encodeURIComponent('report from:alice larger:1M after:2026/12/03 before:2026/12/18 has:attachment')}`
    )
    await page.getByRole('button', { name: 'Search options' }).click()
    await page.getByRole('dialog', { name: 'Search options' }).waitFor()
    await shoot(page, 'search-options')
    await page.keyboard.press('Escape')

    await page.setViewportSize(NARROW[0] ?? WIDTHS[1])
    await page.getByRole('button', { name: 'Open the menu' }).click()
    await page.getByRole('dialog', { name: 'Menu' }).waitFor()
    await shoot(page, 'drawer', { sizes: NARROW })
    await page.keyboard.press('Escape')

    const held = Promise.withResolvers<void>()
    await page.route('**/v1/threads?*', async (route) => {
        await held.promise
        await route.continue()
    })
    await page.goto(`${APP}/starred`)
    await page.getByRole('status', { name: 'Loading' }).first().waitFor()
    await shoot(page, 'loading')
    held.resolve()
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    const refuse = (route: Route) =>
        route.fulfill({ status: 429, contentType: 'text/plain', body: 'error code: 1027' })
    await page.route('**/v1/status**', refuse)
    await page.goto(`${APP}/inbox`)
    await page
        .getByRole('status')
        .filter({ hasText: "Cloudflare's daily limit is reached" })
        .waitFor()
    await shoot(page, 'limit-banner')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    const real = statusSchema.parse(await asOwner('GET', '/v1/status'))
    await page.route('**/v1/status**', (route) =>
        route.fulfill({ json: { ...real, storage: { ...real.storage, r2Bytes: 8.6e9 } } })
    )
    await page.goto(`${APP}/inbox`)
    await page.getByRole('status').filter({ hasText: 'free storage is used' }).waitFor()
    await shoot(page, 'storage-banner')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.route('**/v1/**', refuse)
    await page.goto(`${APP}/inbox`)
    await page.getByText('The mailbox did not open').waitFor()
    await shoot(page, 'limit-start')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
}

async function setupScreens(browser: Browser) {
    await fetch(`${FAKE}/__fake/reset`, { method: 'POST' })
    const context = await browser.newContext({ viewport: WIDTHS[0] })
    watch(context)
    const page = await context.newPage()
    const wait = { timeout: 180_000 }
    await page.goto(APP)
    const field = page.getByRole('textbox', { name: 'API token' })
    await field.waitFor()
    await shoot(page, 'token')
    await field.fill('bad-token-0123456789abcdefghij')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('alert').waitFor()
    await shoot(page, 'token-refused')
    await field.fill('good-token-0123456789abcdefghij')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('heading', { name: 'Choose the domain' }).waitFor(wait)
    await page.getByRole('radio', { name: 'lumen.test' }).check()
    await shoot(page, 'domain-picker')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByText('Turning on Email Routing for lumen.test').waitFor(wait)
    await shoot(page, 'steps-waiting')
    await page.getByRole('heading', { name: 'Your mailbox is ready' }).waitFor(wait)
    await shoot(page, 'overview')

    const domain = page.getByRole('region', { name: 'Domain' })
    await domain.getByText('Comes to this mailbox').waitFor()
    await shoot(page, 'domain', { section: domain })
    const recipients = page.getByRole('region', { name: 'Recipients' })
    await recipients.getByRole('textbox', { name: 'Address to verify' }).fill('friend@example.com')
    await recipients.getByRole('button', { name: 'Add', exact: true }).click()
    await recipients
        .getByRole('list', { name: 'Verified addresses' })
        .getByRole('listitem')
        .first()
        .waitFor()
    await shoot(page, 'recipients', { section: recipients })
    const usage = page.getByRole('region', { name: 'Usage' })
    await usage.getByText('Worker requests today').waitFor()
    await shoot(page, 'usage', { section: usage })
    await page.getByRole('button', { name: 'Remove the mailbox' }).click()
    await page.getByRole('alertdialog').waitFor()
    // the open dialog hides the page from roles
    await shoot(page, 'remove', {
        section: page.locator('section').filter({ hasText: 'Remove the mailbox' }),
    })
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    await page.getByRole('heading', { name: 'Your mailbox is removed' }).waitFor(wait)
    await shoot(page, 'removed')
    await context.close()

    const busy = await browser.newContext()
    watch(busy)
    const limited = await busy.newPage()
    await limited.route('**/api/**', (route) =>
        route.fulfill({ status: 429, contentType: 'text/plain', body: 'error code: 1027' })
    )
    await limited.goto(APP)
    await limited.getByRole('heading', { name: 'Setup is busy today' }).waitFor()
    await shoot(limited, 'busy-day')
    await busy.close()
    await fetch(`${FAKE}/__fake/reset`, { method: 'POST' })
}

await withBrowser(async (browser) => {
    if (app === 'mail') await mailScreens(browser)
    else await setupScreens(browser)
    check('no page had an error', problems.length === 0, problems)
    await sheets(browser)
})
console.log(`\nThe pictures are in ${FOLDER}, and a sheet for each screen in ${FOLDER}/sheets.`)
finish()
