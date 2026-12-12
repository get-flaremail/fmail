import { existsSync } from 'node:fs'
import {
    type Browser,
    type BrowserContext,
    chromium,
    type Locator,
    type Page,
} from 'playwright-core'

const HELIUM = '/Applications/Helium.app/Contents/MacOS/Helium'

export const APP = process.env.APP_URL ?? 'http://localhost:5173'
export const MAIL = process.env.MAIL_URL ?? 'http://localhost:8787'
export const FAKE = process.env.FAKE_URL ?? 'http://localhost:8788'
export const SETUP_URL = `https://${process.env.FMAIL_DOMAIN || 'setup.flaremail.app'}`

export async function withBrowser<T>(run: (browser: Browser) => Promise<T>) {
    const executablePath = process.env.CHROMIUM ?? HELIUM
    if (!existsSync(executablePath)) {
        throw new Error('Install Helium, or set CHROMIUM to a Chromium-based browser')
    }
    const browser = await chromium.launch({ executablePath })
    // browser.newPage goes through newContext too
    const newContext = browser.newContext.bind(browser)
    browser.newContext = async (options) => watchPolicy(await newContext(options))
    try {
        return await run(browser)
    } finally {
        await browser.close()
    }
}

let failures = 0
const violations: string[] = []

function watchPolicy(context: BrowserContext) {
    context.on('console', (message) => {
        if (message.text().includes('Content Security Policy')) violations.push(message.text())
    })
    return context
}

export function check(name: string, pass: boolean, seen?: unknown) {
    const detail = pass || seen === undefined ? '' : `\n    saw ${JSON.stringify(seen)}`
    console.log(`${pass ? '✓' : '✗'} ${name}${detail}`)
    if (!pass) failures += 1
}

export function finish() {
    if (violations.length > 0) {
        check('no page breaks its Content Security Policy', false, [...new Set(violations)])
    }
    console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} failed.`)
    process.exitCode = failures === 0 ? 0 : 1
}

export function shows(locator: Locator) {
    return locator.waitFor({ timeout: 10_000 }).then(
        () => true,
        () => false
    )
}

export async function eventually(test: () => Promise<boolean>, within = 5000) {
    for (let attempt = 0; attempt < within / 200; attempt++) {
        // biome-ignore lint/performance/noAwaitInLoops: each attempt waits for the one before
        if (await test()) return true
        await new Promise((resolve) => setTimeout(resolve, 200))
    }
    return false
}

export async function tabUntil(page: Page, target: Locator, presses = 30) {
    await target.waitFor()
    for (let press = 0; press < presses; press++) {
        // biome-ignore lint/performance/noAwaitInLoops: one key at a time
        await page.keyboard.press('Tab')
        if (await target.evaluate((element) => element === document.activeElement)) return true
    }
    return false
}
