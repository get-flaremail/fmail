// Usage: npm run dev, then node scripts/checks/lists.mts
import {
    statusSchema,
    type ThreadSummary,
    threadDetailSchema,
    threadPageSchema,
} from '@flaremail/worker/contract'
import type { Page } from 'playwright-core'
import { APP, check, eventually, finish, shows, withBrowser } from './kit.mts'
import { asOwner, deliver, rowsOf, sidebar, signIn } from './mailbox.mts'

const ME = 'me@example.test'
const SECOND = 'hello@example.test'
const INBOX = /^Inbox/u
const SECOND_ROW = /^hello@example\.test/u
const ADDRESS_IN_URL = /[?&]address=hello%40example\.test/u
const UNREAD_IN_URL = /[?&]unread=true/u

async function threads(query: string) {
    return threadPageSchema.parse(await asOwner('GET', `/v1/threads?${query}`))
}

async function thread(id: string) {
    const detail = threadDetailSchema.safeParse(await asOwner('GET', `/v1/threads/${id}`))
    return detail.success ? detail.data.thread : null
}

function toolbarOf(page: Page) {
    return page.getByRole('toolbar', { name: 'Actions on the list' })
}

function rowOf(page: Page, subject: string) {
    return rowsOf(page).filter({ hasText: `${subject} –` })
}

async function gone(page: Page, subject: string) {
    return await rowOf(page, subject)
        .waitFor({ state: 'detached', timeout: 5000 })
        .then(
            () => true,
            () => false
        )
}

function unreadOnPage(list: readonly ThreadSummary[]) {
    return list.filter((item) => item.unreadCount > 0).length
}

await withBrowser(async (browser) => {
    const context = await browser.newContext()
    const page = await context.newPage()
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
            problems.push(message.text())
    })
    await signIn(page)
    const inbox = (await threads('view=inbox')).threads

    const archived = inbox[3]
    if (!archived) throw new Error('The seeded inbox is too small')
    await rowOf(page, archived.subject).hover()
    await rowOf(page, archived.subject).getByRole('button', { name: 'Archive' }).click()
    check('an archived conversation leaves the inbox at once', await gone(page, archived.subject))
    check(
        'the Worker has it in the archive',
        await eventually(async () => (await thread(archived.id))?.mailbox === 'archive')
    )
    await page.getByRole('button', { name: 'Undo' }).click()
    check('undo brings it back to the list', await shows(rowOf(page, archived.subject)))
    check(
        'the Worker has it in the inbox again',
        await eventually(async () => (await thread(archived.id))?.mailbox === 'inbox')
    )

    const starred = inbox[5]
    if (!starred) throw new Error('The seeded inbox is too small')
    await rowOf(page, starred.subject)
        .getByRole('button', { name: `Star ${starred.subject}` })
        .click()
    check(
        'a star shows at once',
        (await rowOf(page, starred.subject)
            .getByRole('button', { name: `Remove the star from ${starred.subject}` })
            .getAttribute('aria-pressed')) === 'true'
    )
    check(
        'the Worker has it starred',
        await eventually(async () => (await thread(starred.id))?.starred === true)
    )
    await sidebar(page).getByRole('link', { name: 'Starred' }).click()
    check('Starred lists it', await shows(rowOf(page, starred.subject)))
    await rowOf(page, starred.subject)
        .getByRole('button', { name: `Remove the star from ${starred.subject}` })
        .click()
    check('removing the star in Starred takes it off the list', await gone(page, starred.subject))
    check(
        'the Worker has no star on it',
        await eventually(async () => (await thread(starred.id))?.starred === false)
    )

    await sidebar(page).getByRole('link', { name: INBOX }).click()
    await rowsOf(page).first().waitFor()
    await page.getByRole('checkbox', { name: 'Select all on this page' }).check()
    await toolbarOf(page).getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Mark as unread' }).click()
    check(
        'a selected page marked unread is unread on the Worker',
        await eventually(async () => unreadOnPage((await threads('view=inbox')).threads) === 50)
    )
    await toolbarOf(page).getByRole('button', { name: 'Mark as read' }).click()
    check(
        'the same page marked read is read on the Worker',
        await eventually(async () => unreadOnPage((await threads('view=inbox')).threads) === 0)
    )
    const status = statusSchema.parse(await asOwner('GET', '/v1/status'))
    check(
        'the sidebar shows the unread count of the Worker',
        await eventually(
            async () =>
                (await sidebar(page).getByRole('link', { name: INBOX }).textContent()) ===
                `Inbox${status.inboxUnread}`
        ),
        await sidebar(page).getByRole('link', { name: INBOX }).textContent()
    )
    check(
        'the title shows the unread count',
        await eventually(
            async () => (await page.title()) === `Inbox (${status.inboxUnread}) - FMail`
        ),
        await page.title()
    )

    const first = await threads('view=inbox')
    const second = await threads(`view=inbox&cursor=${encodeURIComponent(first.nextCursor ?? '')}`)
    await toolbarOf(page).getByRole('button', { name: 'Older' }).click()
    check(
        'Older shows the next 50',
        (await shows(page.getByText('51–100'))) &&
            (await shows(rowOf(page, second.threads[0]?.subject ?? 'none')))
    )
    await toolbarOf(page).getByRole('button', { name: 'Newer' }).click()
    check('Newer goes back to the first 50', await shows(page.getByText('1–50')))

    await sidebar(page).getByRole('link', { name: SECOND_ROW }).click()
    await page.waitForURL(ADDRESS_IN_URL)
    const forSecond = await threads(`view=inbox&address=${encodeURIComponent(SECOND)}`)
    check(
        'an address in the sidebar shows only its conversations',
        await eventually(async () => (await rowsOf(page).count()) === forSecond.threads.length),
        { shown: await rowsOf(page).count(), worker: forSecond.threads.length }
    )
    await page.getByRole('button', { name: 'Unread', exact: true }).click()
    await page.waitForURL(UNREAD_IN_URL)
    const unreadForSecond = await threads(
        `view=inbox&address=${encodeURIComponent(SECOND)}&unread=1`
    )
    check(
        'the unread filter shows only unread conversations',
        (await eventually(
            async () => (await rowsOf(page).count()) === unreadForSecond.threads.length
        )) && unreadOnPage(unreadForSecond.threads) === unreadForSecond.threads.length,
        { shown: await rowsOf(page).count(), worker: unreadForSecond.threads.length }
    )
    await sidebar(page).getByRole('link', { name: 'Sent' }).click()
    await page.waitForURL(`${APP}/sent`)
    check('a view from the sidebar drops the filters', page.url() === `${APP}/sent`, page.url())

    await page.getByRole('searchbox', { name: 'Search mail' }).fill('invoice')
    await page.keyboard.press('Enter')
    await page.waitForURL(`${APP}/search?q=invoice`)
    const found = threadPageSchema.parse(await asOwner('GET', '/v1/search?q=invoice'))
    check(
        'search shows what the Worker finds',
        (await eventually(async () => (await rowsOf(page).count()) === found.threads.length)) &&
            (await shows(rowOf(page, found.threads[0]?.subject ?? 'none'))),
        { shown: await rowsOf(page).count(), worker: found.threads.length }
    )

    await sidebar(page).getByRole('link', { name: INBOX }).click()
    await rowsOf(page).first().waitFor()
    const [doomed, alsoDoomed] = (await threads('view=inbox')).threads.slice(7, 9)
    if (!(doomed && alsoDoomed)) throw new Error('The seeded inbox is too small')
    for (const item of [doomed, alsoDoomed]) {
        await rowOf(page, item.subject).hover()
        await rowOf(page, item.subject).getByRole('button', { name: 'Move to the trash' }).click()
        await gone(page, item.subject)
    }
    await sidebar(page).getByRole('link', { name: 'Trash' }).click()
    await rowOf(page, doomed.subject).getByRole('checkbox').check()
    await toolbarOf(page).getByRole('button', { name: 'Delete forever' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete forever' }).click()
    check(
        'Delete forever removes the conversation from the Worker',
        (await gone(page, doomed.subject)) &&
            (await eventually(async () => (await thread(doomed.id)) === null))
    )
    await page.getByRole('button', { name: 'Empty the trash now' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Empty the trash' }).click()
    check(
        'emptying the trash leaves nothing there on the Worker',
        (await shows(page.getByText('The trash is empty.'))) &&
            (await eventually(async () => (await threads('view=trash')).threads.length === 0)) &&
            (await thread(alsoDoomed.id)) === null
    )

    await sidebar(page).getByRole('link', { name: INBOX }).click()
    await rowsOf(page).first().waitFor()
    const kept = (await threads('view=inbox')).threads[0]
    if (!kept) throw new Error('The seeded inbox is empty')
    await page.route('**/v1/threads/actions', (route) =>
        route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'internal', message: 'Something failed.' } }),
        })
    )
    await rowOf(page, kept.subject).hover()
    await rowOf(page, kept.subject).getByRole('button', { name: 'Archive' }).click()
    check(
        'a refused archive puts the conversation back and says so',
        (await shows(page.getByText('Could not archive. Something failed.'))) &&
            (await shows(rowOf(page, kept.subject)))
    )
    await page.unroute('**/v1/threads/actions')

    check('no page had an error', problems.length === 0, problems)
    await context.close()
})

await withBrowser(async (browser) => {
    const page = await (await browser.newContext()).newPage()
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    await signIn(page)
    const stamp = Date.now()
    const subject = `Kept in the trash ${stamp}`
    await deliver({ from: 'someone@people.test', to: ME, subject })
    const [found] = (await threads('view=inbox')).threads.filter((each) =>
        each.subject.includes(String(stamp))
    )
    if (!found) throw new Error('The mail did not arrive')
    await asOwner('POST', '/v1/threads/actions', { ids: [found.id], action: 'trash' })
    await page.goto(`${APP}/search?q=${encodeURIComponent(`in:trash ${stamp}`)}`)
    await rowOf(page, subject).waitFor()

    await rowOf(page, subject).getByRole('checkbox').check()
    check(
        'in a search, the selection of a conversation in the trash can be deleted forever',
        await shows(toolbarOf(page).getByRole('button', { name: 'Delete forever' }))
    )
    await rowOf(page, subject).getByRole('checkbox').uncheck()

    await page.route('**/v1/search?**', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        await route.fallback()
    })
    await page.getByRole('button', { name: `Star ${subject}` }).click()
    await page.waitForTimeout(500)
    check(
        'a star in a search of the trash leaves the row in place',
        (await rowOf(page, subject).count()) === 1
    )
    await page.unroute('**/v1/search?**')
    await asOwner('POST', '/v1/threads/actions', { ids: [found.id], action: 'delete' })
    check('no page had an error', problems.length === 0, problems)
})

await withBrowser(async (browser) => {
    const page = await (await browser.newContext()).newPage()
    await page.clock.install()
    await signIn(page)
    const subject = `Arrives later ${Date.now()}`
    await deliver({ from: 'someone@people.test', to: ME, subject })
    await page.clock.fastForward(61_000)
    check(
        'new mail shows after the next status check',
        await shows(rowsOf(page).filter({ hasText: subject }))
    )

    let asked = 0
    page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/v1/status') asked += 1
    })
    await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    })
    for (let minute = 0; minute < 5; minute++) {
        // biome-ignore lint/performance/noAwaitInLoops: one minute after the other
        await page.clock.fastForward(60_000)
    }
    await page.waitForTimeout(500)
    check('a hidden tab asks for no status', asked === 0, asked)
})

finish()
