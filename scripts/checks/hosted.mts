// The mail app on our host, with several accounts. It needs `npm run dev` for
// the mailbox, and the app for our host at HOST_URL: the build that `npm run demo` serves, made with
// FMAIL_MAILBOXES='http://localhost:8787 https:', or `vite --mode hosted` while the app is written.
import { readFile } from 'node:fs/promises'
import {
    APP_ID,
    draftListSchema,
    threadPageSchema,
    WORKER_VERSION,
} from '@flaremail/worker/contract'
import { buildCorpus, ME } from '@flaremail/worker/corpus'
import type { Page } from 'playwright-core'
import * as z from 'zod/mini'
import { DEV_OWNER } from '../dev-owner.mts'
import { check, eventually, finish, MAIL, shows, withBrowser } from './kit.mts'
import { asOwner, deliverRaw, rowsOf } from './mailbox.mts'

const HOST = process.env.HOST_URL ?? 'http://localhost:8791'
const MAILBOX_HOST = new URL(MAIL).host
const OWN_DOMAIN = 'https://mail.example.test'

const codeFor = async (request: object) =>
    z.object({ code: z.string() }).parse(await asOwner('POST', '/v1/codes', request)).code
const isApi = (url: string) => new URL(url).pathname.startsWith('/v1/')
const _openOn = async (page: Page) => {
    await page.getByRole('button', { name: 'Account' }).click()
    return page.getByRole('menu')
}
const STAMP = Date.now().toString(36)
const MEMBER = `Hosted ${STAMP}`
const MEMBER_USERNAME = `hosted${STAMP}`
const MEMBER_PASSWORD = `hosted member ${STAMP}`
const DRAFT = `Hosted draft ${STAMP}`
const SWITCH = `Hosted switch ${STAMP}`
const OLDER = /runs an older version/u
const PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const widthOf = (image: HTMLImageElement) => image.naturalWidth
const hostedDrafts = async () =>
    draftListSchema
        .parse(await asOwner('GET', '/v1/drafts'))
        .drafts.filter((draft) => draft.content.subject === DRAFT)
const meSchema = z.object({ name: z.string(), addresses: z.array(z.string()) })
const storedSchema = z.object({
    slots: z.array(
        z.nullable(z.object({ deviceId: z.string(), userId: z.string(), url: z.string() }))
    ),
})
const storedIn = async (page: Page) =>
    storedSchema.parse(
        JSON.parse(
            (await page.evaluate(() => localStorage.getItem('fmail:v1:accounts'))) ?? '{"slots":[]}'
        )
    ).slots
const deviceIds = async () =>
    z
        .array(z.object({ id: z.string() }))
        .parse(await asOwner('GET', '/v1/devices'))
        .map((device) => device.id)

for (const message of buildCorpus()) {
    const text = new TextDecoder().decode(message.raw)
    if (['Inline logo', 'Your invoice'].some((subject) => text.includes(`Subject: ${subject}`))) {
        await deliverRaw(message.from, ME, message.raw)
    }
}

const people = z.array(z.object({ id: z.string(), name: z.string() }))
for (const person of people.parse(await asOwner('GET', '/v1/people'))) {
    if (person.name.startsWith('Hosted ')) await asOwner('DELETE', `/v1/people/${person.id}`)
}

await withBrowser(async (browser) => {
    const context = await browser.newContext()
    const page = await context.newPage()

    await page.goto(HOST)
    check(
        "a browser with no account is offered sign-in with the mailbox's address, a username and password, a link, and the demo",
        (await shows(page.getByRole('heading', { name: 'Sign in' }))) &&
            (await shows(page.getByRole('textbox', { name: 'Mailbox address' }))) &&
            (await shows(page.getByRole('textbox', { name: 'Username' }))) &&
            (await shows(page.getByLabel('Password', { exact: true }))) &&
            (await shows(page.getByRole('textbox', { name: 'Sign-in link' }))) &&
            (await shows(page.getByRole('link', { name: 'Try the demo' })))
    )

    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    await page.goto(`${HOST}/pair#${MAILBOX_HOST}/${await codeFor({ kind: 'link' })}`)
    const tellsOutsiders = await shows(page.getByRole('link', { name: 'Get your own' }))
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(`${HOST}/u/0/inbox`)
    check(
        "a link for our host signs the owner in, and the inbox shows at the account's own path",
        await shows(rowsOf(page).first())
    )
    check('the page of a sign-in link tells outsiders how to get their own mailbox', tellsOutsiders)
    const hostApi = requests.filter((url) => url.startsWith(HOST) && isApi(url))
    check(
        'the page asks the mailbox for mail, and our host for nothing but its files',
        hostApi.length === 0 && requests.some((url) => url.startsWith(`${MAIL}/v1/me`)),
        { hostApi, mailbox: requests.filter((url) => url.startsWith(MAIL)).slice(0, 5) }
    )

    const owner = meSchema.parse(await asOwner('GET', '/v1/me'))
    const ownerLabel = owner.name.trim() || 'Owner'
    const member = z.object({ id: z.string() }).parse(
        await asOwner('POST', '/v1/people', {
            name: MEMBER,
            username: MEMBER_USERNAME,
            role: 'member',
            addresses: owner.addresses.slice(-1),
        })
    )
    const invitation = await codeFor({ kind: 'invite', userId: member.id })
    const menu = page.getByRole('menu')
    const openMenu = async (on = page) => {
        await on.getByRole('button', { name: 'Account' }).click()
        return on.getByRole('menu')
    }

    await openMenu()
    await menu.getByRole('menuitem', { name: 'Add another account' }).click()
    await page.waitForURL(`${HOST}/add`)
    await page.getByRole('textbox', { name: 'Sign-in link' }).fill(`${MAIL}/pair#${invitation}`)
    await page.getByRole('button', { name: 'Use the link' }).click()
    await page.waitForURL(`${HOST}/u/1/inbox`)
    const choose = page.getByRole('heading', { name: 'Choose a password' })
    const asked = await shows(choose)
    await page.getByLabel('New password').fill(MEMBER_PASSWORD)
    await page.getByRole('button', { name: 'Save password' }).click()
    check(
        'the member, who has no password yet, chooses one on our host',
        asked && (await shows(page.getByRole('button', { name: 'Account' }))),
        { asked }
    )
    const ownerItem = { name: new RegExp(ownerLabel, 'u') }
    const memberItem = { name: new RegExp(MEMBER, 'u') }
    check(
        'an invitation pasted in "Add another account" adds the member as a second account',
        (await shows((await openMenu()).getByText(MEMBER))) &&
            (await shows(menu.getByRole('menuitem', ownerItem)))
    )

    await menu.getByRole('menuitem', ownerItem).click()
    await page.waitForURL(`${HOST}/u/0/inbox`)
    check(
        'the account menu lists the other account, and picking it opens that account',
        await shows((await openMenu()).getByRole('menuitem', memberItem))
    )
    await page.keyboard.press('Escape')

    const second = await context.newPage()
    await second.goto(`${HOST}/u/1/inbox`)
    const secondIsMember = await shows((await openMenu(second)).getByRole('menuitem', ownerItem))
    await second.keyboard.press('Escape')
    await page.reload()
    const firstIsOwner = await shows((await openMenu()).getByRole('menuitem', memberItem))
    check('two tabs show two accounts, each by its own path', secondIsMember && firstIsOwner)
    await page.keyboard.press('Escape')

    const open = async (subject: string) => {
        const found = threadPageSchema.parse(
            await asOwner('GET', `/v1/search?q=${encodeURIComponent(subject)}`)
        )
        const thread = found.threads.find((each) => each.subject === subject)
        await page.goto(`${HOST}/u/0/inbox/${thread?.id}`)
        await page.getByRole('list', { name: 'Messages' }).waitFor()
    }
    await open('Inline logo')
    const logo = page.locator('iframe').last().contentFrame().getByRole('img', { name: 'Logo' })
    check(
        'an image in mail shows from the mailbox',
        (await eventually(async () => (await logo.evaluate(widthOf)) === 1)) &&
            ((await logo.getAttribute('src')) ?? '').startsWith(`${MAIL}/v1/files/`)
    )
    await open('Your invoice')
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'invoice-december.pdf' }).click(),
    ])
    check(
        'a file downloads from the mailbox, with its name and its bytes',
        download.suggestedFilename() === 'invoice-december.pdf' &&
            (await readFile(await download.path(), 'latin1')).startsWith('%PDF-1.4'),
        download.suggestedFilename()
    )

    await page.getByRole('button', { name: 'Compose' }).click()
    const composer = page.getByRole('dialog').last()
    await composer.getByRole('textbox', { name: 'Subject' }).fill(DRAFT)
    const editor = composer.getByRole('textbox', { name: 'Message' })
    await editor.click()
    await editor.evaluate((element, base64) => {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
        const data = new DataTransfer()
        data.items.add(new File([bytes], 'dot.png', { type: 'image/png' }))
        element.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
        )
    }, PNG_BASE64)
    await eventually(
        async () =>
            (await hostedDrafts()).some((draft) => (draft.content.html ?? '').includes('cid:')),
        15_000
    )
    const fresh = await context.newPage()
    await fresh.goto(`${HOST}/u/0/drafts`)
    await fresh.getByText(DRAFT).first().click()
    const pasted = fresh.getByRole('dialog').last().getByRole('textbox', { name: 'Message' })
    check(
        "a draft's image shows again in a new tab",
        await eventually(async () => (await pasted.locator('img').first().evaluate(widthOf)) === 1)
    )
    await fresh.close()
    await page.evaluate(() => sessionStorage.clear())
    for (const draft of await hostedDrafts()) {
        await asOwner('DELETE', `/v1/drafts/${draft.id}`)
    }

    await page.goto(`${HOST}/u/0/inbox`)
    await page.getByRole('button', { name: 'Compose' }).click()
    await page.getByRole('dialog').last().getByRole('textbox', { name: 'Subject' }).fill(SWITCH)
    await (await openMenu()).getByRole('menuitem', memberItem).click()
    await page.waitForURL(`${HOST}/u/1/inbox`)
    await rowsOf(page).first().waitFor()
    const onMember = await page.getByRole('dialog').filter({ hasText: SWITCH }).count()
    await page.goto(`${HOST}/u/0/inbox`)
    const switched = page.getByRole('dialog').filter({ hasText: SWITCH })
    check(
        'a composer stays with its account when the tab switches to another account',
        onMember === 0 && (await shows(switched))
    )
    await switched.getByRole('button', { name: 'Discard draft' }).click()

    const older = page.getByText(OLDER)
    await page.goto(`${HOST}/u/0/inbox`)
    await rowsOf(page).first().waitFor()
    const currentShowsNone = (await older.count()) === 0
    await page.route(`${MAIL}/v1/health`, (route) =>
        route.fulfill({
            json: { app: APP_ID, version: WORKER_VERSION - 1, web: null },
            headers: { 'access-control-allow-origin': '*' },
        })
    )
    await page.reload()
    check(
        'a mailbox with an older Worker than the app shows a notice, and a current one does not',
        currentShowsNone && (await shows(older))
    )
    await page.unroute(`${MAIL}/v1/health`)

    // A mailbox that moved leaves Cloudflare's 404 at its old address. Cloudflare's own answers
    // have no CORS headers, so the page cannot read them. Playwright adds CORS headers to the
    // answers that it makes up, unless they name an origin.
    const unreadable = { 'access-control-allow-origin': 'https://elsewhere.invalid' }
    const notFound = page.getByRole('heading', { name: 'Mailbox not found' })
    const didNotOpen = page.getByRole('heading', { name: 'The mailbox did not open' })
    await page.route(`${MAIL}/**`, (route) =>
        route.fulfill({
            status: 404,
            contentType: 'text/plain',
            body: 'error code: 1042',
            headers: unreadable,
        })
    )
    await page.reload()
    const moved = await shows(notFound)
    const askedAgain =
        (await shows(page.getByRole('textbox', { name: 'Mailbox address' }))) &&
        (await page.getByRole('textbox', { name: 'Username' }).inputValue()) === DEV_OWNER.username
    await page.unroute(`${MAIL}/**`)
    await page.route(`${MAIL}/**`, (route) => route.abort('internetdisconnected'))
    await page.reload()
    const offline = await shows(didNotOpen)
    await page.unroute(`${MAIL}/**`)
    // On a day without requests, Cloudflare still serves the mailbox's files. The mailbox of
    // `npm run dev` has none, so the step serves its icon.
    await page.route(`${MAIL}/v1/**`, (route) =>
        route.fulfill({
            status: 429,
            contentType: 'text/plain',
            body: 'error code: 1027',
            headers: unreadable,
        })
    )
    await page.route(`${MAIL}/favicon.svg`, (route) =>
        route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
        })
    )
    await page.reload()
    const limited = (await shows(didNotOpen)) && (await notFound.count()) === 0
    await page.unroute(`${MAIL}/v1/**`)
    await page.unroute(`${MAIL}/favicon.svg`)
    check(
        'a mailbox that no longer answers at its address says so, and a lost connection or a day without requests does not',
        moved && offline && limited,
        { moved, offline, limited }
    )
    check(
        '"Mailbox not found" asks for the address where the mailbox is now, with the username filled in',
        askedAgain
    )
    await page.goto(`${HOST}/u/0/inbox`)
    await rowsOf(page).first().waitFor()

    // a page that reloads gets a new time origin
    const pageStarted = await page.evaluate(() => performance.timeOrigin)
    await (await openMenu(second)).getByRole('menuitem', { name: 'Sign out', exact: true }).click()
    await second.waitForURL(`${HOST}/u/0/inbox`)
    const afterOne = await storedIn(page)
    check(
        'signing out of one account forgets it, and the other account stays',
        afterOne[1] === null && afterOne[0] !== null && (await shows(rowsOf(second).first())),
        afterOne
    )
    await page.waitForTimeout(1000)
    await page.waitForLoadState()
    check(
        "the other account's tabs keep their page",
        (await page.evaluate(() => performance.timeOrigin)) === pageStarted
    )
    await second.close()

    await asOwner('DELETE', `/v1/devices/${afterOne[0]?.deviceId}`)
    await page.reload()
    check(
        'an account that its mailbox signed out says so, with the username filled in',
        (await shows(page.getByRole('heading', { name: 'Signed out' }))) &&
            (await page.getByRole('textbox', { name: 'Username' }).inputValue()) ===
                DEV_OWNER.username
    )
    await page.getByLabel('Password', { exact: true }).fill(DEV_OWNER.password)
    await page.getByRole('button', { name: 'Sign in again' }).click()
    const backIn = await shows(rowsOf(page).first())
    const again = await storedIn(page)
    check(
        'the password signs the account in again, in the same place',
        backIn && again[0] !== null && again[0]?.deviceId !== afterOne[0]?.deviceId,
        again
    )
    await asOwner('DELETE', `/v1/devices/${again[0]?.deviceId}`)
    await page.reload()
    await page.getByRole('button', { name: 'Remove from this browser' }).click()
    await page.waitForURL(`${HOST}/`)
    check(
        'removing it leaves the browser with no account',
        (await shows(page.getByRole('heading', { name: 'Sign in' }))) &&
            (await storedIn(page)).every((slot) => slot === null)
    )

    await page.getByRole('textbox', { name: 'Mailbox address' }).fill(MAILBOX_HOST)
    await page.getByRole('textbox', { name: 'Username' }).fill(DEV_OWNER.username)
    await page.getByLabel('Password', { exact: true }).fill(DEV_OWNER.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(`${HOST}/u/0/inbox`)
    check(
        "the owner signs in with the mailbox's address, their username and password",
        await shows(rowsOf(page).first())
    )
    await page.goto(`${HOST}/add`)
    await page.getByRole('textbox', { name: 'Mailbox address' }).fill(MAILBOX_HOST)
    await page.getByRole('textbox', { name: 'Username' }).fill(MEMBER_USERNAME)
    await page.getByLabel('Password', { exact: true }).fill(MEMBER_PASSWORD)
    await page.getByRole('button', { name: 'Add account' }).click()
    await page.waitForURL(`${HOST}/u/1/inbox`)
    const memberRows = await shows(rowsOf(page).first())
    const listed = await shows((await openMenu()).getByText(MEMBER))
    await page.keyboard.press('Escape')
    check(
        '"Add another account" takes the address, username and password of the member',
        memberRows && listed,
        { memberRows, listed }
    )
    const both = (await storedIn(page)).flatMap((slot) => (slot ? [slot.deviceId] : []))
    await (await openMenu()).getByRole('menuitem', { name: 'Sign out of all accounts' }).click()
    await page.waitForURL(`${HOST}/`)
    const left = await deviceIds()
    check(
        '"Sign out of all accounts" ends each session and forgets every account',
        both.length === 2 &&
            !left.includes(both[0] ?? '') &&
            (await storedIn(page)).every((slot) => slot === null) &&
            (await shows(page.getByRole('heading', { name: 'Sign in' }))),
        { both, owner: left.includes(both[0] ?? '') }
    )

    // A mailbox at a domain of its own, which its owner attached in Cloudflare's dashboard. The
    // browser applies the page's policy before the check sends the domain to the local mailbox.
    await context.route(`${OWN_DOMAIN}/**`, async (route) => {
        const url = new URL(route.request().url())
        await route.fulfill({
            response: await route.fetch({ url: `${MAIL}${url.pathname}${url.search}` }),
        })
    })
    await page.getByRole('textbox', { name: 'Mailbox address' }).fill(new URL(OWN_DOMAIN).host)
    await page.getByRole('textbox', { name: 'Username' }).fill(DEV_OWNER.username)
    await page.getByLabel('Password', { exact: true }).fill(DEV_OWNER.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    const ownRows = await shows(rowsOf(page).first())
    const [ownAccount] = await storedIn(page)
    check(
        'a mailbox at a domain of its own signs in on our host, and its mail shows',
        ownRows && ownAccount?.url === OWN_DOMAIN,
        { ownRows, url: ownAccount?.url, problem: await page.getByRole('alert').allTextContents() }
    )
    if (ownRows) {
        await (await openMenu()).getByRole('menuitem', { name: 'Sign out', exact: true }).click()
        await page.waitForURL(`${HOST}/`)
    }
    await context.unroute(`${OWN_DOMAIN}/**`)

    await asOwner('DELETE', `/v1/people/${member.id}`)
    await context.close()
})
finish()
