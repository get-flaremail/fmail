// Start it first: node scripts/demo/build.mts, then node scripts/demo/serve.mts
import type { Page } from 'playwright-core'
import { check, eventually, finish, SETUP_URL, shows, withBrowser } from './kit.mts'

const DEMO = process.env.DEMO_URL ?? 'http://localhost:8791/demo'
const DAY = 24 * 60 * 60 * 1000
const LATER = 30 * DAY
const TIME_OF_DAY = /\d{1,2}:\d{2}/u
const API = /^\/v1\/(?!files\/)/u

const rows = (page: Page) => page.getByRole('list', { name: 'Conversations' }).getByRole('listitem')
const rowOf = (page: Page, subject: string) => rows(page).filter({ hasText: `${subject} –` })
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Mail' })

async function open(page: Page, subject: string) {
    await rowOf(page, subject).getByRole('link').first().click()
    await page.getByRole('heading', { name: subject }).waitFor()
}

async function back(page: Page) {
    await page.getByRole('button', { name: 'Back to the list' }).click()
    await rows(page).first().waitFor()
}

const toast = (page: Page, text: string) =>
    shows(page.getByRole('status').filter({ hasText: text }))

await withBrowser(async (browser) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const origin = new URL(DEMO).origin
    const outside: string[] = []
    const api: string[] = []
    await context.route('**/*', async (route) => {
        const url = new URL(route.request().url())
        if (url.origin !== origin) {
            outside.push(url.href)
            await route.abort()
            return
        }
        if (API.test(url.pathname)) api.push(`${route.request().method()} ${url.pathname}`)
        await route.continue()
    })
    await context.clock.install({ time: Date.now() + LATER })
    const errors: string[] = []
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(DEMO)

    check(
        'the demo opens on an inbox of made-up mail',
        await shows(rowOf(page, 'Welcome to the FMail demo'))
    )
    check(
        'it says what it is, and links to setup',
        (await shows(page.getByText('A demo with made-up mail.'))) &&
            (await page.getByRole('link', { name: 'Set up yours' }).getAttribute('href')) ===
                `${SETUP_URL}/`
    )
    const welcome = (await rowOf(page, 'Welcome to the FMail demo').textContent()) ?? ''
    check('a month later, the newest mail still came in today', TIME_OF_DAY.test(welcome), welcome)

    await open(page, 'Photos from Lisbon')
    await page.getByRole('button', { name: 'lisbon-sunset.jpg' }).click()
    const photo = page.getByRole('dialog').getByRole('img', { name: 'lisbon-sunset.jpg' })
    const width = await photo.evaluate(async (element) => {
        if (!(element instanceof HTMLImageElement)) return 0
        await element.decode()
        return element.naturalWidth
    })
    check('its photos open, from files of its own', width === 1200, width)
    await page.keyboard.press('Escape')
    await back(page)

    await open(page, 'Your receipt from Corner Bakery')
    const frame = page.locator('iframe').first().contentFrame()
    check('HTML mail shows in its frame', await shows(frame.getByText('Two cardamom buns')))
    await page.getByRole('button', { name: 'More' }).last().click()
    await page.getByRole('menuitem', { name: 'Show original' }).click()
    const original = page.getByRole('dialog', { name: 'Original message' })
    check(
        'the original message shows, as the Worker kept it',
        await shows(original.getByText('receipts@cornerbakery.example').first())
    )
    await page.keyboard.press('Escape')
    await back(page)

    await rowOf(page, 'Your talk was accepted!')
        .getByRole('button', { name: 'Remove the star from Your talk was accepted!' })
        .click()
    await rowOf(page, 'Thanks for the recommendation!')
        .getByRole('button', { name: 'Star Thanks for the recommendation!' })
        .click()
    await sidebar(page).getByRole('link', { name: 'Starred' }).click()
    check(
        'stars change, and Starred follows',
        (await shows(rowOf(page, 'Thanks for the recommendation!'))) &&
            (await eventually(
                async () => (await rowOf(page, 'Your talk was accepted!').count()) === 0
            ))
    )

    await sidebar(page).getByRole('link', { name: 'Inbox' }).click()
    await open(page, 'Your order has shipped')
    await page.getByRole('button', { name: 'Archive' }).first().click()
    await rows(page).first().waitFor()
    const gone = await eventually(
        async () => (await rowOf(page, 'Your order has shipped').count()) === 0
    )
    await sidebar(page).getByRole('link', { name: 'Archive' }).click()
    check(
        'archiving moves a conversation from the inbox to the archive',
        gone && (await shows(rowOf(page, 'Your order has shipped')))
    )

    await open(page, 'Your order has shipped')
    await page.getByRole('button', { name: 'Labels' }).first().click()
    await page.getByRole('menuitemcheckbox', { name: 'Travel' }).click()
    await page.keyboard.press('Escape')
    await sidebar(page)
        .getByRole('list', { name: 'Labels' })
        .getByRole('link', { name: 'Travel' })
        .click()
    check('a new label shows in its list', await shows(rowOf(page, 'Your order has shipped')))

    await page.getByRole('searchbox', { name: 'Search mail' }).fill('invoice')
    await page.keyboard.press('Enter')
    const found = await eventually(async () => (await rows(page).count()) === 2)
    check(
        'search finds the conversations whose words match',
        found &&
            (await shows(rowOf(page, 'Invoice INV-2041 for the illustrations'))) &&
            (await shows(rowOf(page, 'Welcome to the FMail demo'))),
        await rows(page).allTextContents()
    )
    for (const [name, text, subjects] of [
        [
            'from: finds the conversations that a person wrote in',
            'from:tom',
            ['Launch checklist for Friday'],
        ],
        [
            'has:attachment counts the files of the same message',
            'from:priya has:attachment',
            ['Invitation: Design review, Thursday 10:00'],
        ],
        [
            'subject: looks in the subject only',
            'subject:invoice',
            ['Invoice INV-2041 for the illustrations'],
        ],
        [
            'label: finds a label in other capitals, also in the archive',
            'label:receipts',
            [
                'Invoice INV-2041 for the illustrations',
                'Your receipt from Corner Bakery',
                'Your bill for November',
            ],
        ],
        [
            'after: takes a day',
            'after:2001/01/01 subject:invoice',
            ['Invoice INV-2041 for the illustrations'],
        ],
    ] as const) {
        await page.getByRole('searchbox', { name: 'Search mail' }).fill(text)
        await page.keyboard.press('Enter')
        const listed = await eventually(async () => {
            const texts = await rows(page).allTextContents()
            return (
                texts.length === subjects.length &&
                subjects.every((subject) => texts.some((row) => row.includes(`${subject} –`)))
            )
        })
        check(name, listed, await rows(page).allTextContents())
    }

    await page.getByRole('button', { name: 'Compose' }).click()
    const window = page.getByRole('dialog').last()
    await window.getByRole('combobox', { name: 'To' }).fill('friend@example.com')
    await window.getByRole('combobox', { name: 'To' }).press('Enter')
    await window.getByRole('textbox', { name: 'Subject' }).fill('Hello from the demo')
    await window.getByRole('textbox', { name: 'Message' }).click()
    await page.keyboard.type('It works without a mailbox.')
    await window.getByRole('button', { name: 'Send', exact: true }).click()
    const sent = await toast(page, 'Message sent.')
    await sidebar(page).getByRole('link', { name: 'Sent' }).click()
    check(
        'a new message "goes out", and waits in Sent',
        sent && (await shows(rowOf(page, 'Hello from the demo')))
    )

    await sidebar(page).getByRole('link', { name: 'Inbox' }).click()
    await open(page, 'Lunch on Thursday?')
    await page.getByRole('button', { name: 'Reply', exact: true }).last().click()
    const reply = page.getByRole('region', { name: 'Reply' })
    await reply.getByRole('textbox', { name: 'Message' }).click()
    await page.keyboard.type('Looking forward to it.')
    await reply.getByRole('button', { name: 'Send', exact: true }).click()
    const replied = await toast(page, 'Message sent.')
    const newest = page.locator('iframe').last().contentFrame()
    check(
        'a reply joins its conversation',
        replied && (await shows(newest.getByText('Looking forward to it.'))),
        { replied }
    )

    await sidebar(page).getByRole('link', { name: 'Drafts' }).click()
    check(
        'the draft waits in Drafts',
        await shows(page.getByText('Proposal for the spring workshop').first())
    )
    check(
        'and the messages that went out are not there',
        (await page.getByText('Hello from the demo').count()) === 0 &&
            (await page.getByText('Looking forward to it.').count()) === 0,
        await page.getByRole('list', { name: 'Drafts' }).allTextContents()
    )

    await page.goto(`${DEMO}/settings/people`)
    check(
        'Settings shows the people of the mailbox',
        await shows(page.getByText('Sam Lee').first())
    )
    await page.goto(`${DEMO}/settings/devices`)
    check('and its devices', await shows(page.getByText('Pixel 9').first()))
    await page.goto(`${DEMO}/settings/webhooks`)
    await page.getByRole('button', { name: 'Send a test' }).first().click()
    check(
        'a webhook test calls nobody, and says so',
        await shows(page.getByText('The demo sends nothing.').first())
    )

    check('no request leaves the demo', outside.length === 0, outside)
    check('and none goes to a mailbox', api.length === 0, api)
    check('no page fails', errors.length === 0, errors)
    await context.close()
})
finish()
