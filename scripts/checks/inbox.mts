// Usage: npm run dev, then node scripts/checks/inbox.mts
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { threadPageSchema } from '@flaremail/worker/contract'
import type { Page } from 'playwright-core'
import * as z from 'zod/mini'
import { DEV_OWNER } from '../dev-owner.mts'
import { APP, check, finish, shows, withBrowser } from './kit.mts'
import { asOwner, newLink, rowsOf, sidebar } from './mailbox.mts'

const deviceListSchema = z.array(
    z.object({ id: z.string(), platform: z.string(), createdAt: z.number() })
)

async function webDevices() {
    const devices = deviceListSchema.parse(await asOwner('GET', '/v1/devices'))
    return devices.filter((device) => device.platform === 'web')
}

function statusOfMe(page: Page) {
    return page.evaluate(async () => (await fetch('/v1/me')).status)
}

const API_ADDRESS = /['"`]\/v1/u
const INBOX = /^Inbox/u
const INBOX_WITH_COUNT = /Inbox\d+/u
const STAY = /^Stay signed in/u

function filesIn(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
            ? filesIn(path.join(folder, entry.name))
            : [path.join(folder, entry.name)]
    )
}

const withApiAddresses = filesIn('mail/src').filter((file) =>
    API_ADDRESS.test(readFileSync(file, 'utf8'))
)
check(
    "the API's addresses are in the connection module only",
    withApiAddresses.join() === 'mail/src/lib/connection.ts',
    withApiAddresses
)

await withBrowser(async (browser) => {
    const context = await browser.newContext()
    const page = await context.newPage()
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => {
        // the browser reports each refused request, such as a 401 while signed out
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
            problems.push(message.text())
    })

    await page.goto(APP)
    await page.getByRole('heading', { name: 'Sign in' }).waitFor()
    check(
        'a browser that is not signed in is told how to sign in',
        await shows(page.getByRole('textbox', { name: 'Sign-in code' }))
    )
    check(
        'it asks for a username and password',
        (await page.getByRole('textbox', { name: 'Username' }).count()) === 1 &&
            (await page.getByLabel('Password', { exact: true }).count()) === 1
    )

    const link = await newLink()
    const devicesBefore = (await webDevices()).length
    await page.goto(link)
    await page.getByRole('button', { name: 'Sign in' }).waitFor()
    check(
        'a link waits for a click before it is used',
        (await webDevices()).length === devicesBefore,
        (await webDevices()).length
    )
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(`${APP}/inbox`)
    const rows = rowsOf(page)
    await rows.first().waitFor()
    check(
        'the seeded inbox shows its first page of 50',
        (await rows.count()) === 50,
        await rows.count()
    )
    const latest = threadPageSchema
        .parse(await asOwner('GET', '/v1/threads?view=inbox'))
        .threads.slice(0, 3)
        .map((thread) => thread.subject)
    const shown = await Promise.all([0, 1, 2].map((index) => rows.nth(index).textContent()))
    check(
        "the rows show the Worker's newest conversations, in order",
        latest.length === 3 && latest.every((subject, index) => shown[index]?.includes(subject)),
        { latest, shown }
    )
    const unread = await sidebar(page).getByRole('link', { name: INBOX }).textContent()
    check(
        'the sidebar shows the unread count of the inbox',
        INBOX_WITH_COUNT.test(unread ?? ''),
        unread
    )

    const cookies = await context.cookies()
    const session = cookies.find((cookie) => cookie.name === '__Host-fmail-session')
    check(
        'the session is a cookie that no script can read',
        session?.httpOnly === true &&
            session.sameSite === 'Strict' &&
            !(await page.evaluate(() => document.cookie)).includes('fmail'),
        { session: session?.httpOnly, sameSite: session?.sameSite }
    )
    check(
        'the page holds no token of the session',
        !(
            await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
        ).includes(session?.value ?? 'no session')
    )

    for (const [view, empty] of [
        ['Sent', 'No sent mail.'],
        ['Trash', 'The trash is empty.'],
    ] as const) {
        await sidebar(page).getByRole('link', { name: view }).click()
        await page.getByText(empty).or(rowsOf(page).first()).waitFor()
        check(
            `${view} opens from the sidebar`,
            page.url() === `${APP}/${view.toLowerCase()}`,
            page.url()
        )
    }
    await page.goto(`${APP}/nothing-here`)
    check(
        'an unknown address says so, inside the shell',
        (await shows(page.getByText('This page does not exist.'))) &&
            (await page.getByRole('navigation', { name: 'Mail' }).isVisible())
    )

    await page.getByRole('button', { name: 'Close the menu' }).click()
    await page.reload()
    await page.getByRole('button', { name: 'Open the menu' }).waitFor()
    check(
        'the closed sidebar stays closed after a reload',
        (await page.getByRole('navigation', { name: 'Mail' }).boundingBox())?.width === 72,
        await page.getByRole('navigation', { name: 'Mail' }).boundingBox()
    )
    await page.getByRole('button', { name: 'Open the menu' }).click()

    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitemradio', { name: 'Dark' }).click()
    await page.reload()
    check(
        'the dark theme stays after a reload',
        (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark'
    )
    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitemradio', { name: 'Same as the system' }).click()

    const second = await newLink()
    await page.goto(second)
    await page.getByRole('heading', { name: 'Sign in as someone else?' }).waitFor()
    await page.getByRole('button', { name: STAY }).click()
    await page.waitForURL(`${APP}/inbox`)
    check('staying signed in keeps the session', (await statusOfMe(page)) === 200)

    const beforeSwitch = (await webDevices()).length
    await page.goto(second)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(`${APP}/inbox`)
    await rows.first().waitFor()
    check(
        'signing in again ends the session that the browser had',
        (await webDevices()).length === beforeSwitch,
        { before: beforeSwitch, after: (await webDevices()).length }
    )

    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await page.getByRole('textbox', { name: 'Sign-in code' }).waitFor()
    check(
        'signing out ends the session',
        (await statusOfMe(page)) === 401 && (await webDevices()).length === beforeSwitch - 1,
        (await webDevices()).length
    )

    await page.getByRole('textbox', { name: 'Username' }).fill(DEV_OWNER.username)
    await page.getByLabel('Password', { exact: true }).fill(DEV_OWNER.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(`${APP}/inbox`)
    check('the owner signs in with their username and password', await shows(rows.first()))

    await page.goto(await newLink())
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(`${APP}/inbox`)
    await rows.first().waitFor()
    const [newest] = (await webDevices()).toSorted((a, b) => b.createdAt - a.createdAt)
    await asOwner('DELETE', `/v1/devices/${newest?.id}`)
    await sidebar(page).getByRole('link', { name: 'Archive' }).click()
    check(
        'a session that ends on another device shows as signed out at the next request',
        await shows(page.getByRole('textbox', { name: 'Sign-in code' }))
    )

    await page.goto(second)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByRole('alert').waitFor()
    check(
        'a link that was used says so',
        ((await page.getByRole('alert').textContent()) ?? '').includes('expired or was used'),
        await page.getByRole('alert').textContent()
    )

    check('no page had an error', problems.length === 0, problems)
    await context.close()
})

finish()
