// Usage: npm run dev, then node scripts/checks/addresses.mts
import {
    copyListSchema,
    mailboxSettingsSchema,
    meSchema,
    threadPageSchema,
} from '@flaremail/worker/contract'
import { check, eventually, finish, SETUP_URL, shows, withBrowser } from './kit.mts'
import { asOwner, deliver, rowsOf, sidebar, signIn } from './mailbox.mts'

const OTHER = /Other addresses/u
const REFUSE = /Refuse it/u
const KEEP = /Keep it in Other addresses/u
const STAMP = Date.now()
const LOCAL = `visitor${STAMP}`
const ADDRESS = `${LOCAL}@example.test`
const SUBJECT = `For a new address ${STAMP}`
const BACKUP = 'backup@elsewhere.test'
const COPY = 'Forward a copy to'

async function subjects(view: 'inbox' | 'other') {
    const page = threadPageSchema.parse(await asOwner('GET', `/v1/threads?view=${view}`))
    return page.threads.map((thread) => thread.subject)
}

async function addresses() {
    return meSchema.parse(await asOwner('GET', '/v1/me')).addresses
}

async function copies() {
    return copyListSchema.parse(await asOwner('GET', '/v1/copies')).copies
}

await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await signIn(page)

    await deliver({ from: 'someone@sender.test', to: ADDRESS, subject: SUBJECT })
    check(
        'mail for an address that the mailbox does not have waits in other',
        await eventually(async () => (await subjects('other')).includes(SUBJECT)),
        await subjects('other')
    )
    check('and not in the inbox', !(await subjects('inbox')).includes(SUBJECT))
    const other = sidebar(page).getByRole('link', { name: OTHER })
    await other.click()
    check(
        'an owner opens it from the sidebar',
        await shows(rowsOf(page).filter({ hasText: SUBJECT }))
    )

    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitem', { name: 'Settings' }).click()
    await page
        .getByRole('navigation', { name: 'Settings' })
        .getByRole('link', { name: 'Addresses' })
        .click()
    const add = page.getByRole('region', { name: 'Add an address' })
    await add.getByLabel('Address').fill(LOCAL)
    await add.getByRole('button', { name: 'Add the address' }).click()
    const part = page.getByRole('region', { name: ADDRESS })
    check('an owner adds the address in Settings', await shows(part))
    check('the mailbox has it', (await addresses()).includes(ADDRESS))
    check(
        'its mail is in the inbox now',
        (await subjects('inbox')).includes(SUBJECT) && !(await subjects('other')).includes(SUBJECT)
    )

    await part.getByLabel(COPY).fill(BACKUP)
    await part.getByRole('button', { name: 'Save' }).click()
    await page.getByText(`${ADDRESS} is saved.`).first().waitFor()
    const copied = await deliver({
        from: 'someone@sender.test',
        to: ADDRESS,
        subject: `Copied ${STAMP}`,
    })
    check(
        "an owner forwards a copy of the address's mail outside",
        copied.length === 1 && copied[0] === BACKUP,
        copied
    )
    const verify = part.getByRole('link', { name: 'Verify it in setup' })
    check(
        'and learns where to verify the outside address',
        (await verify.getAttribute('href')) ===
            `${SETUP_URL}/recipients?address=${encodeURIComponent(BACKUP)}`
    )
    await part.getByLabel(COPY).fill('')
    await part.getByRole('button', { name: 'Save' }).click()
    check(
        'emptying the field stops the copy',
        await eventually(async () => (await copies()).length === 0),
        await copies()
    )

    await part.getByRole('button', { name: 'Remove' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    await part.waitFor({ state: 'detached' })
    check('an owner removes it', !(await addresses()).includes(ADDRESS))
    check('and its mail goes back to other', (await subjects('other')).includes(SUBJECT))

    const otherMail = page.getByRole('region', { name: 'Mail for other addresses' })
    await otherMail.getByLabel(COPY).fill(BACKUP)
    await otherMail.getByRole('button', { name: 'Save' }).click()
    check(
        'an owner forwards a copy of the mail for other addresses',
        await eventually(async () =>
            (await copies()).some((copy) => copy.key === '*@example.test' && copy.to === BACKUP)
        ),
        await copies()
    )
    const stranger = await deliver({
        from: 'someone@sender.test',
        to: `stranger${STAMP}@example.test`,
        subject: `For a stranger ${STAMP}`,
    })
    check('which goes out with that mail', stranger[0] === BACKUP, stranger)
    check(
        'and refusing that mail then means only forwarding it',
        await shows(page.getByRole('radio', { name: `Only forward it to ${BACKUP}` }))
    )
    await otherMail.getByLabel(COPY).fill('')
    await otherMail.getByRole('button', { name: 'Save' }).click()
    check(
        'emptying the field stops that copy, and refusing it refuses it again',
        (await shows(page.getByRole('radio', { name: REFUSE }))) &&
            (await eventually(async () => (await copies()).length === 0))
    )

    await page.getByRole('radio', { name: REFUSE }).check()
    await page.getByText('Your choice is saved.').first().waitFor()
    const refused = await deliver({ from: 'someone@sender.test', to: ADDRESS, subject: 'Refused' })
        .then(() => 'delivered')
        .catch((error: unknown) => String(error))
    check('an owner can refuse such mail', refused.includes('Delivery failed'), refused)
    await page.getByRole('radio', { name: KEEP }).check()
    check(
        'and keep it again',
        await eventually(
            async () =>
                mailboxSettingsSchema.parse(await asOwner('GET', '/v1/mailbox')).otherMail ===
                'keep'
        )
    )

    const ids = []
    for (const view of ['inbox', 'other']) {
        const page = threadPageSchema.parse(await asOwner('GET', `/v1/threads?view=${view}`))
        ids.push(
            ...page.threads
                .filter((each) => each.subject.endsWith(`${STAMP}`))
                .map((each) => each.id)
        )
    }
    if (ids.length > 0) await asOwner('POST', '/v1/threads/actions', { ids, action: 'delete' })
    check('no page errors', errors.length === 0, errors)
})
finish()
