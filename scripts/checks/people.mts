// Usage: npm run dev, then node scripts/checks/people.mts
import { meSchema, threadPageSchema } from '@flaremail/worker/contract'
import type { Browser, Page } from 'playwright-core'
import * as z from 'zod/mini'
import { APP, check, eventually, finish, MAIL, shows, withBrowser } from './kit.mts'
import { asOwner, rowsOf, signIn } from './mailbox.mts'

const run = Date.now() % 100_000
const MEMBER = `Mia ${run}`
const USERNAME = `mia${run}`
const SECOND = `Lee ${run}`
const SECOND_USERNAME = `lee${run}`
const PASSWORDS = {
    chosen: `mia chosen ${run}`,
    changed: `mia changed ${run}`,
    reset: `mia reset ${run}`,
    second: `lee given ${run}`,
}
const ADDRESS = 'hello@example.test'
const SUBJECT = `From the member ${run}`
const PAIRING_CODE = /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u
const QR_CODE = /code to scan/u
const SEND_WAIT_MS = 15_000

const sentListSchema = z.object({
    result: z.array(z.object({ subject: z.string(), messageId: z.string() })),
})
const sentSchema = z.object({ result: z.object({ from: z.string() }) })

async function sentFrom(subject: string) {
    const list = sentListSchema.parse(
        await (await fetch(`${MAIL}/cdn-cgi/explorer/api/local/email/sending?per_page=100`)).json()
    )
    const found = list.result.find((mail) => mail.subject === subject)
    if (!found) return null
    const detail = await fetch(
        `${MAIL}/cdn-cgi/explorer/api/local/email/sending?email_id=${encodeURIComponent(found.messageId)}`
    )
    return sentSchema.parse(await detail.json()).result.from
}

async function sentFromWithin(subject: string): Promise<string | null> {
    let from: string | null = null
    await eventually(async () => {
        from = await sentFrom(subject)
        return from !== null
    }, SEND_WAIT_MS)
    return from
}

function askAs(page: Page, input: { method: string; path: string; body?: unknown }) {
    return page.evaluate(async ({ method, path, body }) => {
        const response = await fetch(path, {
            method,
            ...(body === undefined
                ? {}
                : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
        })
        return { status: response.status, body: await response.json().catch(() => null) }
    }, input)
}

async function newPage(browser: Browser, problems: string[], who: string) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    context.on('weberror', (error) => problems.push(`${who}: ${error.error().message}`))
    return context.newPage()
}

function signInPanel(page: Page) {
    return page.getByRole('heading', { name: 'Sign in', exact: true })
}

async function signInWithPassword(page: Page, username: string, password: string) {
    await page.getByRole('textbox', { name: 'Username' }).fill(username)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

function personRow(page: Page, name: string) {
    return page
        .getByRole('list', { name: 'People' })
        .getByRole('listitem')
        .filter({ hasText: name })
}

await withBrowser(async (browser) => {
    const problems: string[] = []
    const owner = await newPage(browser, problems, 'owner')
    await signIn(owner)

    await owner.goto(`${APP}/settings/people`)
    await owner.getByRole('button', { name: 'Add a person' }).click()
    const form = owner.getByRole('dialog', { name: 'Add a person' })
    await form.getByRole('textbox', { name: 'Name', exact: true }).fill(MEMBER)
    await form.getByRole('textbox', { name: 'Username' }).fill(USERNAME)
    await form.getByRole('checkbox', { name: ADDRESS }).check()
    await form.getByRole('button', { name: 'Add' }).click()
    const invitation = owner.getByRole('dialog', { name: `Invite ${MEMBER}` })
    const field = invitation.getByRole('textbox', { name: 'Invitation link' })
    await field.waitFor()
    const link = await field.inputValue()
    check('adding a person offers their invitation link', link.startsWith(`${APP}/pair#`), link)
    await invitation.getByRole('button', { name: 'Done' }).click()
    check(
        'People lists the member with their username and address',
        await shows(
            personRow(owner, MEMBER).filter({ hasText: USERNAME }).filter({ hasText: ADDRESS })
        )
    )

    const member = await newPage(browser, problems, 'member')
    await member.goto(link)
    check(
        'an invitation tells outsiders how to get their own mailbox',
        (await member.getByRole('link', { name: 'Get your own' }).getAttribute('href')) ===
            'https://flaremail.app/'
    )
    await member.getByRole('button', { name: 'Sign in' }).click()
    const choose = member.getByRole('heading', { name: 'Choose a password' })
    check('the invitation asks a person without a password to choose one', await shows(choose))
    await member.getByLabel('New password').fill(PASSWORDS.chosen)
    await member.getByRole('button', { name: 'Save password' }).click()
    await member.waitForURL(`${APP}/inbox`)
    await rowsOf(member).first().waitFor()
    const me = meSchema.parse((await askAs(member, { method: 'GET', path: '/v1/me' })).body)
    check(
        'the invitation signs the browser in as the member, with one address',
        me.name === MEMBER && me.role === 'member' && me.addresses.join() === ADDRESS,
        me
    )
    const theirs = threadPageSchema.parse(
        (await askAs(member, { method: 'GET', path: '/v1/threads?view=inbox' })).body
    )
    const expected = threadPageSchema.parse(
        await asOwner('GET', `/v1/threads?view=inbox&address=${encodeURIComponent(ADDRESS)}`)
    )
    check(
        "the member's inbox has only that address's mail",
        theirs.threads.length > 0 &&
            theirs.threads.every((thread) => thread.ownAddress === ADDRESS) &&
            theirs.threads.map((thread) => thread.id).join() ===
                expected.threads.map((thread) => thread.id).join() &&
            (await rowsOf(member).count()) === theirs.threads.length,
        { theirs: theirs.threads.length, expected: expected.threads.length }
    )
    await member.goto(`${APP}/settings/people`)
    check(
        'a member has no People settings',
        await shows(member.getByText('This page does not exist.'))
    )

    await member.goto(`${APP}/inbox`)
    await member.getByRole('button', { name: 'Compose' }).click()
    const window = member.getByRole('dialog').last()
    check(
        'the composer of a member with one address offers no other address',
        (await window.getByRole('combobox', { name: 'From' }).count()) === 0
    )
    await window.getByRole('combobox', { name: 'To' }).fill('bob@sender.test')
    await window.getByRole('combobox', { name: 'To' }).press('Enter')
    await window.getByRole('textbox', { name: 'Subject' }).fill(SUBJECT)
    await window.getByRole('button', { name: 'Send', exact: true }).click()
    const from = await sentFromWithin(SUBJECT)
    check('their mail goes out from their address', from?.includes(ADDRESS) === true, from)
    const forged = await askAs(member, {
        method: 'POST',
        path: '/v1/send',
        body: {
            idempotencyKey: crypto.randomUUID(),
            from: { name: '', address: 'me@example.test' },
            to: [{ name: '', address: 'bob@sender.test' }],
            cc: [],
            bcc: [],
            subject: `Not theirs ${run}`,
            text: 'Not theirs.',
            uploads: [],
            context: { kind: 'new' },
        },
    })
    check('and the mailbox refuses a send from another address', forged.status === 403, forged)

    const newcomer = await newPage(browser, problems, 'newcomer')
    await newcomer.goto(`${APP}/inbox`)
    const codeField = newcomer.getByRole('textbox', { name: 'Sign-in code' })
    await codeField.waitFor()
    const code = await codeField.inputValue()
    check(
        'a browser that is not signed in shows a code and a QR code to approve',
        PAIRING_CODE.test(code) &&
            (await newcomer.getByRole('img', { name: QR_CODE }).count()) === 1,
        code
    )
    check(
        'the sign-in page tells outsiders how to get their own mailbox',
        (await newcomer.getByRole('link', { name: 'Get your own' }).count()) === 1
    )
    await owner.goto(`${APP}/settings/devices`)
    await owner.getByRole('textbox', { name: 'Code on the new device' }).fill(code)
    await owner.getByRole('button', { name: 'Next' }).click()
    check(
        'the owner sees which browser asks',
        await shows(owner.getByText('asks to sign in as you'))
    )
    await owner.getByRole('button', { name: 'Approve' }).click()
    await newcomer.waitForURL(`${APP}/inbox`, { timeout: 10_000 }).catch(() => undefined)
    check(
        'and once approved, the new browser opens the inbox as the owner',
        (await shows(rowsOf(newcomer).first())) &&
            meSchema.parse((await askAs(newcomer, { method: 'GET', path: '/v1/me' })).body).role ===
                'owner'
    )

    await owner.goto(`${APP}/settings/devices`)
    const theirDevice = owner
        .getByRole('list', { name: 'Devices' })
        .getByRole('listitem')
        .filter({ hasText: MEMBER })
    await theirDevice.getByRole('button', { name: 'Remove' }).click()
    await owner.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    await shows(owner.getByRole('status').filter({ hasText: 'is signed out' }))
    await member.reload()
    check("removing the member's device signs it out", await shows(signInPanel(member)))

    await signInWithPassword(member, USERNAME, 'not the password')
    check(
        'a wrong password is refused, and says so',
        await shows(member.getByRole('alert').filter({ hasText: 'not right' }))
    )
    await signInWithPassword(member, USERNAME.toUpperCase(), PASSWORDS.chosen)
    await member.waitForURL(`${APP}/inbox`)
    check(
        'the member signs in with their username, in any case, and their password',
        (await shows(rowsOf(member).first())) &&
            meSchema.parse((await askAs(member, { method: 'GET', path: '/v1/me' })).body).name ===
                MEMBER
    )

    await member.goto(`${APP}/settings/password`)
    await member.getByLabel('Current password').fill(PASSWORDS.chosen)
    await member.getByLabel('New password').fill(PASSWORDS.changed)
    await member.getByRole('button', { name: 'Change password' }).click()
    await shows(member.getByRole('status').filter({ hasText: 'password is changed' }))
    const elsewhere = await newPage(browser, problems, 'member elsewhere')
    await elsewhere.goto(`${APP}/inbox`)
    await signInWithPassword(elsewhere, USERNAME, PASSWORDS.changed)
    check(
        'a person changes their own password with the current one',
        await shows(rowsOf(elsewhere).first())
    )
    await elsewhere.context().close()

    await owner.goto(`${APP}/settings/people`)
    await owner.getByRole('button', { name: 'Add a person' }).click()
    const secondForm = owner.getByRole('dialog', { name: 'Add a person' })
    await secondForm.getByRole('textbox', { name: 'Name', exact: true }).fill(SECOND)
    await secondForm.getByRole('textbox', { name: 'Username' }).fill(SECOND_USERNAME)
    await secondForm.getByLabel('Password').fill(PASSWORDS.second)
    await secondForm.getByRole('checkbox', { name: ADDRESS }).check()
    await secondForm.getByRole('button', { name: 'Add' }).click()
    await personRow(owner, SECOND).waitFor()
    const offered = await owner.getByRole('dialog', { name: `Invite ${SECOND}` }).count()
    const second = await newPage(browser, problems, 'second member')
    await second.goto(`${APP}/inbox`)
    await signInWithPassword(second, SECOND_USERNAME, PASSWORDS.second)
    check(
        'an owner who gives a password offers no invitation, and the person signs in with it',
        offered === 0 && (await shows(rowsOf(second).first())),
        { offered }
    )
    await second.context().close()

    await personRow(owner, MEMBER).getByRole('button', { name: 'Reset password' }).click()
    const reset = owner.getByRole('dialog', { name: `Reset the password of ${MEMBER}` })
    await reset.getByLabel('New password').fill(PASSWORDS.reset)
    await reset.getByRole('button', { name: 'Reset password' }).click()
    await reset.waitFor({ state: 'hidden' })
    await member.reload()
    const signedOut = await shows(signInPanel(member))
    await signInWithPassword(member, USERNAME, PASSWORDS.reset)
    check(
        "an owner's reset signs the member out, and the new password works",
        signedOut && (await shows(rowsOf(member).first())),
        { signedOut }
    )

    await owner.goto(`${APP}/settings/devices`)
    await owner.getByRole('list', { name: 'Devices' }).waitFor()
    check(
        'the mail app makes no sign-in links',
        (await owner.getByRole('button', { name: 'Make a sign-in link' }).count()) === 0
    )

    await owner.goto(`${APP}/settings/people`)
    for (const name of [SECOND, MEMBER]) {
        await personRow(owner, name).getByRole('button', { name: 'Remove' }).click()
        await owner.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
        await eventually(async () => (await personRow(owner, name).count()) === 0)
    }
    check(
        'and can remove the members',
        (await personRow(owner, MEMBER).count()) + (await personRow(owner, SECOND).count()) === 0
    )

    check('no page had an error', problems.length === 0, problems)
    for (const page of [owner, member, newcomer]) await page.context().close()
})

finish()
