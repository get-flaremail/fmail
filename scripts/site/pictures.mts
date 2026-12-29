// Usage: node scripts/site/pictures.mts
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { withBrowser } from '../checks/kit.mts'

const DEMO = process.env.DEMO_URL ?? 'http://localhost:8791/demo'
const SCREENS = path.resolve('.workspace/showcase/screens')
const TAKEN = path.resolve('.workspace/site-screens')
const TARGET = path.resolve('docs/public/images')
const NOW = new Date('2026-12-17T18:30:00')

const PICTURES = [
    { from: `${TAKEN}/inbox-light.png`, to: 'inbox.webp', width: 2560 },
    { from: `${TAKEN}/inbox-light.png`, to: 'inbox-1280.webp', width: 1280 },
    { from: `${TAKEN}/inbox-dark.png`, to: 'inbox-dark.webp', width: 2560 },
    { from: `${TAKEN}/inbox-dark.png`, to: 'inbox-dark-1280.webp', width: 1280 },
    { from: `${TAKEN}/tablet-thread.png`, to: 'tablet-thread.webp', width: 1400 },
    { from: `${SCREENS}/ios/07-setup-working.png`, to: 'phone-ios-setup.webp', width: 600 },
    { from: `${SCREENS}/android/10-inbox.png`, to: 'phone-android-inbox.webp', width: 600 },
]

const rows = (page: Page) => page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')

async function mailbox(
    browser: Browser,
    input: { width: number; height: number; scheme: 'light' | 'dark' }
) {
    const page = await browser.newPage({
        viewport: { width: input.width, height: input.height },
        deviceScaleFactor: 2,
        colorScheme: input.scheme,
    })
    await page.clock.setFixedTime(NOW)
    const answer = await page.goto(DEMO).catch(() => null)
    if (!answer?.ok()) throw new Error(`Serve the demo first, with npm run demo: ${DEMO}`)
    await rows(page).first().waitFor()
    const welcome = rows(page).filter({ hasText: 'Welcome to the FMail demo' })
    await welcome.getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Archive', exact: true }).first().click()
    await welcome.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page
        .getByText('A demo with made-up mail.')
        .locator('xpath=ancestor::div[1]')
        .evaluate((banner) => banner.remove())
    await page.mouse.move(0, 0)
    await page.waitForTimeout(600)
    return page
}

mkdirSync(TAKEN, { recursive: true })
await withBrowser(async (browser) => {
    for (const scheme of ['light', 'dark'] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: one page at a time
        const page = await mailbox(browser, { width: 1280, height: 800, scheme })
        await page.screenshot({ path: `${TAKEN}/inbox-${scheme}.png` })
        await page.close()
    }
    const tablet = await mailbox(browser, { width: 1180, height: 820, scheme: 'dark' })
    await rows(tablet)
        .filter({ hasText: 'Launch checklist for Friday' })
        .getByRole('link')
        .first()
        .click()
    await tablet.getByRole('heading', { name: 'Launch checklist for Friday' }).waitFor()
    await tablet.mouse.move(0, 0)
    await tablet.waitForTimeout(600)
    await tablet.screenshot({ path: `${TAKEN}/tablet-thread.png` })
})

for (const picture of PICTURES) {
    if (!existsSync(picture.from))
        throw new Error(
            `Take the screens first, as .workspace/showcase/README.md says: ${picture.from}`
        )
    const target = path.join(TARGET, picture.to)
    const run = spawnSync(
        'cwebp',
        [
            '-quiet',
            '-q',
            '84',
            '-m',
            '6',
            '-resize',
            String(picture.width),
            '0',
            picture.from,
            '-o',
            target,
        ],
        { stdio: 'inherit' }
    )
    if (run.error) throw new Error('Install cwebp, such as with brew install webp')
    if (run.status !== 0) throw new Error(`cwebp failed on ${picture.from}`)
    console.log(
        `${path.relative(process.cwd(), target)}: ${Math.round(statSync(target).size / 1024)} KiB`
    )
}
