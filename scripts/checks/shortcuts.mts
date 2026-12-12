// Usage: npm run dev, then node scripts/checks/shortcuts.mts
import { threadPageSchema } from '@flaremail/worker/contract'
import type { Page } from 'playwright-core'
import { APP, check, eventually, finish, shows, withBrowser } from './kit.mts'
import { asOwner, deliver, rowsOf, sidebar, signIn } from './mailbox.mts'

const run = Date.now() % 100_000
const oldest = `Keys ${run}-1`
const older = `Keys ${run}-2`
const newer = `Keys ${run}-3`
const newest = `Keys ${run}-4`
const IN_CONVERSATION = /\/inbox\/./u
const TRIED = ['c', '/', 'g then i', '?', 'j', 'k', 'e', '#', 's', 'l', 'x', 'r', 'a', 'f', 'u']

for (const subject of [oldest, older, newer, newest]) {
    // biome-ignore lint/performance/noAwaitInLoops: in order, so the newest comes last
    await deliver({ from: 'keys@sender.test', to: 'me@example.test', subject })
}
await eventually(async () => {
    const page = threadPageSchema.parse(await asOwner('GET', '/v1/threads?view=inbox'))
    return page.threads.some((thread) => thread.subject === newest)
})

const focusedRow = (page: Page) =>
    page.evaluate(() => document.activeElement?.closest('li[data-thread]')?.textContent ?? '')
const focusedName = (page: Page) =>
    page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
const rowOf = (page: Page, subject: string) => rowsOf(page).filter({ hasText: subject })
const heading = (page: Page) => page.getByRole('heading', { level: 1 }).textContent()

async function shortcutList(page: Page) {
    await page.keyboard.press('?')
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await dialog.waitFor()
    const keys = await Promise.all(
        (await dialog.locator('dt').all()).map(async (term) =>
            (await term.locator('kbd').allTextContents()).join(' then ')
        )
    )
    await page.keyboard.press('Escape')
    return keys
}

async function anywhere(page: Page) {
    const listed = await shortcutList(page)
    check(
        '"?" lists the keys, and the list names each key that this check tries',
        listed.length === TRIED.length && TRIED.every((key) => listed.includes(key)),
        listed
    )
    const search = page.getByRole('searchbox', { name: 'Search mail' })
    await search.click()
    await page.keyboard.press('c')
    check(
        'a key typed into a field is only typed',
        (await search.inputValue()) === 'c' &&
            (await page.getByRole('dialog', { name: 'New message' }).count()) === 0
    )
    await search.fill('')
    await page.keyboard.press('Tab')
    await page.keyboard.press('/')
    check(
        '"/" puts the cursor into the search box',
        (await focusedName(page)) === 'Search mail' && (await search.inputValue()) === ''
    )
    await page.keyboard.press('Tab')
    await page.keyboard.press('c')
    const composer = page.getByRole('dialog', { name: 'New message' })
    check('"c" opens a new message', await shows(composer))
    await composer.getByRole('button', { name: 'Save and close' }).click()
}

async function inList(page: Page) {
    await page.keyboard.press('j')
    const first = await focusedRow(page)
    await page.keyboard.press('j')
    const second = await focusedRow(page)
    await page.keyboard.press('k')
    check(
        '"j" and "k" move through the list',
        first.includes(newest) &&
            second.includes(newer) &&
            (await focusedRow(page)).includes(newest),
        { first, second }
    )
    await page.keyboard.press('x')
    const box = rowOf(page, newest).getByRole('checkbox')
    check('"x" selects the conversation', await box.isChecked())
    await page.keyboard.press('x')
    const row = rowOf(page, newest)
    await page.keyboard.press('s')
    const starred = await shows(row.getByRole('button', { name: `Remove the star from ${newest}` }))
    await page.keyboard.press('s')
    check(
        '"s" stars the conversation, and again takes the star off',
        starred && (await shows(row.getByRole('button', { name: `Star ${newest}` })))
    )
    await page.keyboard.press('e')
    check(
        '"e" archives the conversation, and the next one gets the cursor',
        (await eventually(async () => (await rowOf(page, newest).count()) === 0)) &&
            (await focusedRow(page)).includes(newer)
    )
    await page.keyboard.press('#')
    check(
        '"#" moves the conversation to the trash',
        (await eventually(async () => (await rowOf(page, newer).count()) === 0)) &&
            (await focusedRow(page)).includes(older)
    )
    await page.keyboard.press('l')
    check('"l" opens the labels', await shows(page.getByRole('menu').getByText('Label as')))
    await page.keyboard.press('Escape')
    await rowOf(page, older).getByRole('checkbox').uncheck()
}

async function openRow(page: Page, subject: string) {
    await rowOf(page, subject).getByRole('link').click()
    await page.waitForURL(IN_CONVERSATION)
    await page.getByRole('toolbar', { name: 'Actions on this conversation' }).waitFor()
}

async function answerWith(page: Page, key: string, name: string) {
    const answer = page.getByRole('region', { name })
    for (let attempt = 0; attempt < 5; attempt++) {
        // biome-ignore lint/performance/noAwaitInLoops: one press at a time
        await page.keyboard.press(key)
        const shown = await answer.waitFor({ timeout: 2000 }).then(
            () => true,
            () => false
        )
        if (shown) return answer
    }
    return null
}

async function inReply(page: Page) {
    const reply = await answerWith(page, 'r', 'Reply')
    if (!reply) return
    await reply.getByRole('button', { name: 'Bold' }).focus()
    await page.keyboard.press('s')
    await page.waitForTimeout(1000)
    check(
        'keys do nothing in a reply, also on its buttons',
        (await page
            .getByRole('toolbar', { name: 'Actions on this conversation' })
            .getByRole('button', { name: 'Star', exact: true })
            .count()) === 1
    )
    await reply.getByRole('button', { name: 'Save and close' }).click()
    await reply.waitFor({ state: 'detached' })
}

async function inConversation(page: Page) {
    await openRow(page, older)
    for (const [key, name, what] of [
        ['r', 'Reply', 'reply'],
        ['a', 'Reply', 'reply to all'],
        ['f', 'Forward', 'forward'],
    ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: one answer at a time
        const answer = await answerWith(page, key, name)
        check(`"${key}" starts the ${what}`, answer !== null)
        if (!answer) continue
        await answer.getByRole('button', { name: 'Save and close' }).click()
        await answer.waitFor({ state: 'detached' })
    }
    await inReply(page)
    await page.keyboard.press('j')
    const next = await eventually(async () => (await heading(page)) === oldest)
    await page.keyboard.press('k')
    check(
        '"j" and "k" open the older and the newer conversation',
        next && (await eventually(async () => (await heading(page)) === older))
    )
    const actions = page.getByRole('toolbar', { name: 'Actions on this conversation' })
    await page.keyboard.press('s')
    const starred = await shows(actions.getByRole('button', { name: 'Remove the star' }))
    await page.keyboard.press('s')
    check(
        '"s" stars the conversation, and again takes the star off',
        starred && (await shows(actions.getByRole('button', { name: 'Star', exact: true })))
    )
    await page.keyboard.press('l')
    check('"l" opens the labels', await shows(page.getByRole('menu').getByText('Label as')))
    await page.keyboard.press('Escape')
    await page.keyboard.press('u')
    check('"u" goes back to the list', await shows(rowOf(page, older)))
    await openRow(page, older)
    await page.keyboard.press('e')
    check(
        '"e" archives it, and goes back to the list',
        (await shows(rowOf(page, oldest))) &&
            (await eventually(async () => (await rowOf(page, older).count()) === 0))
    )
    await openRow(page, oldest)
    await page.keyboard.press('#')
    check(
        '"#" moves it to the trash',
        await eventually(
            async () => page.url() === `${APP}/inbox` && (await rowOf(page, oldest).count()) === 0
        )
    )
}

await withBrowser(async (browser) => {
    const context = await browser.newContext()
    const problems: string[] = []
    context.on('weberror', (error) => problems.push(error.error().message))
    const page = await context.newPage()
    await signIn(page)
    await rowOf(page, newest).waitFor()

    await anywhere(page)
    await inList(page)
    await inConversation(page)

    await sidebar(page).getByRole('link', { name: 'Sent' }).click()
    await page.waitForURL(`${APP}/sent`)
    await page.keyboard.press('g')
    await page.keyboard.press('i')
    check(
        '"g" then "i" goes to the inbox',
        await eventually(async () => page.url() === `${APP}/inbox`)
    )

    check('no page had an error', problems.length === 0, problems)
})
finish()
