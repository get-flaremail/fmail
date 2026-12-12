// Usage: npm run dev, then node scripts/checks/keyboard.mts
import type { Page } from 'playwright-core'
import { check, eventually, finish, shows, withBrowser } from './kit.mts'
import { deliver, newLink, rowsOf } from './mailbox.mts'

const run = Date.now() % 100_000
const SUBJECT = `Keyboard ${run}`

interface Focus {
    name: string
    shows: boolean
}

function focused(): Focus | null {
    const element = document.activeElement
    if (!element || element === document.body) return null
    const style = getComputedStyle(element)
    const ring =
        (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== 'none'
    const typing = element.matches(
        'input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable="true"]'
    )
    const name =
        element.getAttribute('aria-label') ??
        element.textContent?.trim().slice(0, 30) ??
        element.tagName.toLowerCase()
    return { name, shows: ring || typing }
}

async function tabThrough(page: Page, presses: number) {
    const seen: Focus[] = []
    for (let press = 0; press < presses; press++) {
        // biome-ignore lint/performance/noAwaitInLoops: one key at a time
        await page.keyboard.press('Tab')
        const now = await page.evaluate(focused)
        if (now) seen.push(now)
    }
    return seen
}

async function tabTo(page: Page, name: string) {
    for (let press = 0; press < 30; press++) {
        // biome-ignore lint/performance/noAwaitInLoops: one key at a time
        await page.keyboard.press('Tab')
        if ((await page.evaluate(focused))?.name === name) return true
    }
    return false
}

await deliver({ from: 'keyboard@sender.test', to: 'me@example.test', subject: SUBJECT })

await withBrowser(async (browser) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const problems: string[] = []
    context.on('weberror', (error) => problems.push(error.error().message))
    const page = await context.newPage()

    await page.goto(await newLink())
    await page.getByRole('button', { name: 'Sign in' }).waitFor()
    const reached = await tabTo(page, 'Sign in')
    await page.keyboard.press('Enter')
    check('Tab and Enter sign in', reached && (await shows(rowsOf(page).first())))

    const inbox = await tabThrough(page, 45)
    const hidden = inbox.filter((item) => !item.shows).map((item) => item.name)
    check('in the inbox, everything that Tab reaches shows its focus', hidden.length === 0, hidden)
    check(
        'Tab reaches the top bar, the sidebar and the list',
        ['Search mail', 'Compose', 'Inbox', 'Refresh'].every((name) =>
            inbox.some((item) => item.name.startsWith(name))
        ),
        inbox.map((item) => item.name)
    )

    await page.goto(page.url())
    await rowsOf(page).filter({ hasText: SUBJECT }).waitFor()
    await page.keyboard.press('j')
    await page.keyboard.press('Enter')
    const actions = page.getByRole('toolbar', { name: 'Actions on this conversation' })
    check('"j" and Enter open the newest conversation', await shows(actions))
    const conversation = await tabThrough(page, 25)
    const hiddenHere = conversation.filter((item) => !item.shows).map((item) => item.name)
    check(
        'in a conversation, everything that Tab reaches shows its focus',
        hiddenHere.length === 0,
        hiddenHere
    )

    await page.keyboard.press('Escape')
    await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('r')
    const reply = page.getByRole('region', { name: 'Reply' })
    await reply.waitFor()
    const writing = await eventually(
        () =>
            page.evaluate(
                () => document.activeElement?.closest('[contenteditable="true"]') !== null
            ),
        3000
    )
    check('a reply starts with the focus in its text', writing)
    await page.keyboard.type('Thanks, this works without a mouse.')
    await page.keyboard.press('ControlOrMeta+Enter')
    check(
        'Ctrl+Enter sends it',
        await shows(page.getByText('Message sent.')),
        await page.getByRole('status').allTextContents()
    )

    await page.keyboard.press('r')
    await reply.waitFor()
    await eventually(
        () =>
            page.evaluate(
                () => document.activeElement?.closest('[contenteditable="true"]') !== null
            ),
        3000
    )
    await page.keyboard.type('Thanks, ')
    await reply.getByRole('button', { name: 'Text color' }).click()
    await page.getByRole('menuitem', { name: 'Red' }).click()
    await eventually(
        () =>
            page.evaluate(
                () => document.activeElement?.closest('[contenteditable="true"]') !== null
            ),
        2000
    )
    await page.keyboard.type('see you')
    const typed =
        (await reply
            .getByRole('textbox', { name: 'Message' })
            .textContent({ timeout: 2000 })
            .catch(() => null)) ?? ''
    check(
        'after a formatting menu, typing goes on in the text of the reply',
        typed.includes('see you') && (await actions.count()) === 1,
        typed.slice(0, 80)
    )
    await reply
        .getByRole('button', { name: 'Discard draft' })
        .click({ timeout: 2000 })
        .catch(() => undefined)
    await reply.waitFor({ state: 'detached' }).catch(() => undefined)

    await page.keyboard.press('?')
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await dialog.waitFor()
    await tabThrough(page, 6)
    const inside = await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="dialog"]'))
    )
    await page.keyboard.press('Escape')
    check('a dialog keeps the focus, and Escape closes it', inside && (await dialog.count()) === 0)

    await page.setViewportSize({ width: 900, height: 800 })
    await page.goto(page.url())
    await actions.waitFor()
    const menu = await tabTo(page, 'Open the menu')
    await page.keyboard.press('Enter')
    const drawer = page.getByRole('dialog', { name: 'Menu' })
    const opened = await shows(drawer)
    await page.keyboard.press('Escape')
    const closed = (await drawer.count()) === 0
    await eventually(async () => (await page.evaluate(focused))?.name === 'Open the menu', 2000)
    const back = (await page.evaluate(focused))?.name
    check(
        'on a narrow window, the menu opens from the keyboard, and Escape gives the focus back',
        menu && opened && closed && back === 'Open the menu',
        { menu, opened, closed, back }
    )
    check('no page had an error', problems.length === 0, problems)
})
finish()
