// Usage: npm run dev, then node scripts/checks/search.mts
import { labelSchema, threadPageSchema } from '@flaremail/worker/contract'
import type { Locator, Page } from 'playwright-core'
import { check, eventually, finish, shows, withBrowser } from './kit.mts'
import { asOwner, deliver, rowsOf, signIn } from './mailbox.mts'

const ME = 'me@example.test'
const run = Date.now().toString(36)

const box = (page: Page) => page.getByRole('searchbox', { name: 'Search mail' })
const optionsButton = (page: Page) => page.getByRole('button', { name: 'Search options' })
const panel = (page: Page) => page.getByRole('dialog', { name: 'Search options' })
const field = (page: Page, name: string) => panel(page).getByRole('textbox', { name, exact: true })
const choice = (page: Page, name: string) =>
    panel(page).getByRole('combobox', { name, exact: true })
const focused = (locator: Locator) => locator.evaluate((node) => node === document.activeElement)

async function hidden(locator: Locator) {
    return await locator.waitFor({ state: 'hidden', timeout: 5000 }).then(
        () => true,
        () => false
    )
}

async function searched(page: Page, text: string, subjects: readonly string[]) {
    return await eventually(async () => {
        if ((await box(page).inputValue()) !== text) return false
        const rows = await rowsOf(page).allTextContents()
        return (
            rows.length === subjects.length &&
            subjects.every((subject) => rows.some((row) => row.includes(`${subject} –`)))
        )
    })
}

await withBrowser(async (browser) => {
    await deliver({ from: `ana-${run}@sender.test`, to: ME, subject: `Budget ${run}` })
    await deliver({ from: `bo-${run}@sender.test`, to: ME, subject: `Lunch ${run}` })
    const arrived = await eventually(
        async () =>
            threadPageSchema.parse(await asOwner('GET', `/v1/search?q=${run}`)).threads.length === 2
    )
    if (!arrived) throw new Error('The mail did not arrive')

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    const searches: URLSearchParams[] = []
    page.on('request', (request) => {
        const url = new URL(request.url())
        if (url.pathname === '/v1/search') searches.push(url.searchParams)
    })
    await signIn(page)
    const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)

    const hasButton = await shows(optionsButton(page))
    check('the search box has a button for its options', hasButton)
    if (!hasButton) return

    await optionsButton(page).click()
    check('it opens the options', await shows(panel(page)))
    check('with the focus in From', await eventually(() => focused(field(page, 'From'))))
    await field(page, 'From').fill(`ana-${run}`)
    await field(page, 'Has the words').fill(run)
    await panel(page).getByRole('button', { name: 'Search', exact: true }).click()
    check(
        'Search writes the fields into the box as operators, and shows what they find',
        await searched(page, `from:ana-${run} ${run}`, [`Budget ${run}`]),
        [await box(page).inputValue(), await rowsOf(page).allTextContents()]
    )
    check('and the panel closes', await hidden(panel(page)))
    check(
        'the app sends its time zone with a search',
        searches.some((search) => search.get('zone') === zone),
        searches.map(String)
    )

    await optionsButton(page).click()
    check(
        'opening the panel fills it from the box',
        (await field(page, 'From').inputValue()) === `ana-${run}` &&
            (await field(page, 'Has the words').inputValue()) === run,
        [await field(page, 'From').inputValue(), await field(page, 'Has the words').inputValue()]
    )
    await page.keyboard.press('Escape')
    check('Escape closes it', await hidden(panel(page)))
    // Radix moves the focus a few milliseconds after the panel has gone
    check(
        'and the focus goes back to its button',
        await eventually(() => focused(optionsButton(page)))
    )
    await box(page).fill(`from:bo-${run} in:anywhere ${run}`)
    await optionsButton(page).click()
    check(
        'what the panel has no field for stays in Has the words',
        (await field(page, 'From').inputValue()) === `bo-${run}` &&
            (await field(page, 'Has the words').inputValue()) === `in:anywhere ${run}`,
        [await field(page, 'From').inputValue(), await field(page, 'Has the words').inputValue()]
    )

    await field(page, 'From').fill('')
    await field(page, 'Has the words').fill(run)
    await field(page, "Doesn't have").fill('lunch')
    await choice(page, 'Size').selectOption({ label: 'greater than' })
    await panel(page).getByRole('spinbutton', { name: 'Size amount' }).fill('1')
    await choice(page, 'Size unit').selectOption({ label: 'MB' })
    await choice(page, 'Date within').selectOption({ label: '1 week' })
    await panel(page).getByLabel('Date', { exact: true }).fill('2026-12-10')
    await choice(page, 'Search').selectOption({ label: 'Inbox' })
    await panel(page).getByRole('checkbox', { name: 'Has attachment' }).check()
    await panel(page).getByRole('button', { name: 'Search', exact: true }).click()
    const everything = `${run} -lunch larger:1M after:2026/12/03 before:2026/12/18 in:inbox has:attachment`
    check(
        'the other fields write words to leave out, a size, days, a folder and files',
        await eventually(async () => (await box(page).inputValue()) === everything),
        await box(page).inputValue()
    )
    await optionsButton(page).click()
    check(
        'and they come back when the panel opens again',
        (await field(page, "Doesn't have").inputValue()) === 'lunch' &&
            (await panel(page).getByRole('spinbutton', { name: 'Size amount' }).inputValue()) ===
                '1' &&
            (await choice(page, 'Date within').inputValue()) === '1 week' &&
            (await panel(page).getByLabel('Date', { exact: true }).inputValue()) === '2026-12-10' &&
            (await panel(page).getByRole('checkbox', { name: 'Has attachment' }).isChecked()),
        await panel(page).textContent()
    )
    await page.keyboard.press('Escape')
    // otherwise the focus that comes back late lands after the next opening
    await eventually(() => focused(optionsButton(page)))

    const amount = (page: Page) => panel(page).getByRole('spinbutton', { name: 'Size amount' })
    await box(page).fill(run)
    await optionsButton(page).click()
    await amount(page).fill('1.5')
    await choice(page, 'Size unit').selectOption({ label: 'MB' })
    await panel(page).getByRole('button', { name: 'Search', exact: true }).click()
    check(
        'a size in parts of a MB is written in MB',
        await eventually(async () => (await box(page).inputValue()) === `${run} larger:1.5M`),
        await box(page).inputValue()
    )
    await optionsButton(page).click()
    check(
        'and comes back in MB',
        (await amount(page).inputValue()) === '1.5' &&
            (await choice(page, 'Size unit').inputValue()) === 'MB',
        [await amount(page).inputValue(), await choice(page, 'Size unit').inputValue()]
    )
    await page.keyboard.press('Escape')
    await eventually(() => focused(optionsButton(page)))
    await box(page).fill(`${run} larger:1024K`)
    await optionsButton(page).click()
    check(
        'a size that the box writes in KB opens in KB, though it is a whole MB',
        (await amount(page).inputValue()) === '1024' &&
            (await choice(page, 'Size unit').inputValue()) === 'KB',
        [await amount(page).inputValue(), await choice(page, 'Size unit').inputValue()]
    )
    await page.keyboard.press('Escape')
    await eventually(() => focused(optionsButton(page)))

    await box(page).fill('')
    await box(page).focus()
    await page.keyboard.press('Tab')
    check('the options button comes after the box', await focused(optionsButton(page)))
    await page.keyboard.press('Enter')
    check('Enter opens the panel in From', await eventually(() => focused(field(page, 'From'))))
    await page.keyboard.type(`bo-${run}`)
    await page.keyboard.press('Enter')
    check(
        'and Enter in a field searches',
        await searched(page, `from:bo-${run}`, [`Lunch ${run}`]),
        [await box(page).inputValue(), await rowsOf(page).allTextContents()]
    )

    const labelName = `Receipts (${run})`
    const label = labelSchema.parse(
        await asOwner('POST', '/v1/labels', { name: labelName, color: 'gray' })
    )
    const budget = threadPageSchema
        .parse(await asOwner('GET', `/v1/search?q=${run}`))
        .threads.find((thread) => thread.subject === `Budget ${run}`)
    await asOwner('POST', '/v1/threads/actions', {
        ids: [budget?.id ?? ''],
        action: 'label',
        label: label.id,
    })
    await page.reload()
    await box(page).fill('')
    await optionsButton(page).click()
    await choice(page, 'Search').selectOption({ label: labelName })
    await panel(page).getByRole('button', { name: 'Search', exact: true }).click()
    check(
        'the search options find the mail of a label whose name has brackets',
        await searched(page, await box(page).inputValue(), [`Budget ${run}`]),
        [await box(page).inputValue(), await rowsOf(page).allTextContents()]
    )
    await asOwner('DELETE', `/v1/labels/${label.id}`)

    const many = Array.from({ length: 18 }, (_, index) => `word${index}`).join(' ')
    await box(page).fill(many)
    await box(page).press('Enter')
    check(
        'a search with more conditions than the mailbox reads says how many it leaves out',
        await shows(page.getByText('leaves out the last 2'))
    )

    await page.setViewportSize({ width: 390, height: 844 })
    await optionsButton(page).click()
    const bounds = await panel(page).boundingBox()
    check(
        'on a phone-sized screen the panel fits the screen',
        bounds !== null && bounds.x >= 0 && bounds.x + bounds.width <= 390,
        bounds
    )
    check(
        'and the page does not scroll sideways',
        await page.evaluate(() => document.documentElement.scrollWidth <= 390)
    )
    check('no page fails', problems.length === 0, problems)
})
finish()
