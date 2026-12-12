// Usage: npm run dev, then node scripts/checks/labels.mts
import { labelListSchema, threadPageSchema } from '@flaremail/worker/contract'
import type { Page } from 'playwright-core'
import { APP, check, eventually, finish, shows, withBrowser } from './kit.mts'
import { asOwner, deliver, rowsOf, sidebar, signIn } from './mailbox.mts'

const run = Date.now() % 100_000
const NAME = `Work ${run}`
const RENAMED = `Projects ${run}`
const OTHER = `Receipts ${run}`
const LABEL_PAGE = /\/label\/\d+$/u

async function labelsOnWorker() {
    return labelListSchema.parse(await asOwner('GET', '/v1/labels')).labels
}

async function subjectsWithLabel(name: string) {
    const label = (await labelsOnWorker()).find((each) => each.name === name)
    if (!label) return []
    const page = threadPageSchema.parse(await asOwner('GET', `/v1/threads?label=${label.id}`))
    return page.threads.map((thread) => thread.subject).toSorted()
}

function labelLink(page: Page, name: string) {
    return sidebar(page).getByRole('list', { name: 'Labels' }).getByRole('link', { name })
}

function listToolbar(page: Page) {
    return page.getByRole('toolbar', { name: 'Actions on the list' })
}

async function makeLabel(page: Page, name: string, color: string) {
    await sidebar(page).getByRole('button', { name: 'New label' }).click()
    const dialog = page.getByRole('dialog', { name: 'New label' })
    await dialog.getByLabel('Name').fill(name)
    await dialog.getByRole('radio', { name: color }).check()
    await dialog.getByRole('button', { name: 'Create' }).click()
    return dialog
}

const subjects = [1, 2, 3].map((number) => `Label me ${run}-${number}`)
for (const subject of subjects) {
    // biome-ignore lint/performance/noAwaitInLoops: in order, so the newest comes last
    await deliver({ from: 'labels@sender.test', to: 'me@example.test', subject })
}
await eventually(async () => {
    const page = threadPageSchema.parse(await asOwner('GET', '/v1/threads?view=inbox'))
    return subjects.every((subject) => page.threads.some((thread) => thread.subject === subject))
})

await withBrowser(async (browser) => {
    const context = await browser.newContext()
    const problems: string[] = []
    context.on('weberror', (error) => problems.push(error.error().message))
    const page = await context.newPage()
    await signIn(page)

    const made = await makeLabel(page, NAME, 'Green')
    await made.waitFor({ state: 'detached' })
    check(
        'a new label shows in the sidebar and on the Worker',
        (await shows(labelLink(page, NAME))) &&
            (await labelsOnWorker()).some((label) => label.name === NAME && label.color === 'green')
    )
    const again = await makeLabel(page, NAME.toUpperCase(), 'Red')
    check(
        'a name in use is refused, and the dialog says why',
        await shows(
            again.getByRole('alert').filter({ hasText: 'already have a label with this name' })
        )
    )
    await again.getByRole('button', { name: 'Cancel' }).click()
    await makeLabel(page, OTHER, 'Blue')

    for (const subject of subjects) {
        // biome-ignore lint/performance/noAwaitInLoops: one checkbox after another
        await page.getByRole('checkbox', { name: `Select ${subject}` }).check()
    }
    await listToolbar(page).getByRole('button', { name: 'Labels' }).click()
    await page.getByRole('menuitemcheckbox', { name: NAME }).click()
    const onWorker = await eventually(
        async () => JSON.stringify(await subjectsWithLabel(NAME)) === JSON.stringify(subjects)
    )
    const item = page.getByRole('menuitemcheckbox', { name: NAME })
    const ticked = await eventually(
        async () => (await item.getAttribute('aria-checked')) === 'true'
    )
    check('the picker puts the label on the selection', onWorker && ticked, {
        onWorker: await subjectsWithLabel(NAME),
        ticked: await item.getAttribute('aria-checked'),
    })
    await page.keyboard.press('Escape')
    const firstRow = rowsOf(page).filter({ hasText: subjects[0] ?? '' })
    check('the rows carry its tag', await shows(firstRow.getByText(NAME, { exact: true })))
    check(
        'the sidebar counts its unread conversations',
        await eventually(
            async () => (await labelLink(page, NAME).textContent())?.endsWith('3') === true
        ),
        await labelLink(page, NAME).textContent()
    )

    await page.getByRole('checkbox', { name: `Select ${subjects[0]}` }).uncheck()
    await listToolbar(page).getByRole('button', { name: 'Labels' }).click()
    await page.getByRole('menuitemcheckbox', { name: OTHER }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('checkbox', { name: `Select ${subjects[0]}` }).check()
    await listToolbar(page).getByRole('button', { name: 'Labels' }).click()
    check(
        'with some of the selection labeled, the picker shows a dash',
        (await page.getByRole('menuitemcheckbox', { name: OTHER }).getAttribute('aria-checked')) ===
            'mixed'
    )
    await page.getByRole('menuitemcheckbox', { name: OTHER }).click()
    check(
        'and a click puts the label on all of them',
        await eventually(
            async () => JSON.stringify(await subjectsWithLabel(OTHER)) === JSON.stringify(subjects)
        )
    )
    await page.getByRole('menuitemcheckbox', { name: OTHER }).click()
    check(
        'a click on a label that all have takes it off',
        await eventually(async () => (await subjectsWithLabel(OTHER)).length === 0)
    )
    await page.keyboard.press('Escape')
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
    check(
        'Undo puts it back',
        await eventually(
            async () => JSON.stringify(await subjectsWithLabel(OTHER)) === JSON.stringify(subjects)
        )
    )

    await labelLink(page, NAME).click()
    await page.waitForURL(LABEL_PAGE)
    check(
        "the label's list holds its conversations, without its own tag",
        (await eventually(async () => (await rowsOf(page).count()) === 3)) &&
            (await rowsOf(page).getByText(NAME, { exact: true }).count()) === 0 &&
            (await rowsOf(page).getByText(OTHER, { exact: true }).count()) === 3
    )
    check('the tab says which label', (await page.title()).startsWith(NAME), await page.title())
    await rowsOf(page)
        .filter({ hasText: subjects[0] ?? '' })
        .getByRole('link')
        .click()
    await page.getByRole('list', { name: 'Messages' }).waitFor()
    const removeTag = page.getByRole('button', { name: `Remove the label ${NAME}` })
    check('an open conversation shows its labels', await shows(removeTag))
    await removeTag.click()
    check(
        'a label comes off the open conversation',
        (await eventually(async () => (await removeTag.count()) === 0)) &&
            (await eventually(async () => (await subjectsWithLabel(NAME)).length === 2))
    )
    await page.getByRole('button', { name: 'Back to the list' }).click()
    check(
        'back in the label list, that conversation has left it',
        await eventually(async () => (await rowsOf(page).count()) === 2)
    )

    const link = labelLink(page, NAME)
    await link.hover()
    await sidebar(page)
        .getByRole('button', { name: `Options for ${NAME}` })
        .click()
    await page.getByRole('menuitem', { name: 'Edit' }).click()
    const edit = page.getByRole('dialog', { name: 'Edit label' })
    await edit.getByLabel('Name').fill(RENAMED)
    await edit.getByRole('radio', { name: 'Purple' }).check()
    await edit.getByRole('button', { name: 'Save' }).click()
    await edit.waitFor({ state: 'detached' })
    check(
        'a renamed label keeps its conversations',
        (await shows(labelLink(page, RENAMED))) &&
            (await subjectsWithLabel(RENAMED)).length === 2 &&
            (await labelsOnWorker()).some(
                (label) => label.name === RENAMED && label.color === 'purple'
            )
    )
    check(
        'the tab follows the new name',
        await eventually(async () => (await page.title()).startsWith(RENAMED))
    )

    await labelLink(page, RENAMED).hover()
    await sidebar(page)
        .getByRole('button', { name: `Options for ${RENAMED}` })
        .click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await page.waitForURL(`${APP}/inbox`)
    check(
        'a deleted label leaves the sidebar, the Worker and the rows, and its list goes to the inbox',
        (await eventually(async () => (await labelLink(page, RENAMED).count()) === 0)) &&
            !(await labelsOnWorker()).some((label) => label.name === RENAMED) &&
            (await rowsOf(page).getByText(RENAMED, { exact: true }).count()) === 0
    )
    await page.goto(`${APP}/label/999999`)
    check(
        'the list of a label that does not exist says so',
        await shows(page.getByRole('alert').filter({ hasText: 'This label no longer exists' }))
    )

    const other = (await labelsOnWorker()).find((label) => label.name === OTHER)
    if (other) await asOwner('DELETE', `/v1/labels/${other.id}`)
    check('no page had an error', problems.length === 0, problems)
    await context.close()
})

finish()
