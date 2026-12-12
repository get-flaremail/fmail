// Usage: npm run dev, then node scripts/checks/tabs.mts
import { APP, check, finish, shows, withBrowser } from './kit.mts'
import { newLink, rowsOf, signIn } from './mailbox.mts'

const SOON = { timeout: 5000 }

await withBrowser(async (browser) => {
    const context = await browser.newContext()
    const problems: string[] = []
    context.on('weberror', (error) => problems.push(error.error().message))
    const first = await context.newPage()
    await signIn(first)
    const second = await context.newPage()
    await second.goto(`${APP}/inbox`)
    await rowsOf(second).first().waitFor()

    await first.getByRole('button', { name: 'Account' }).click()
    await first.getByRole('menuitem', { name: 'Sign out' }).click()
    const signInScreen = second.getByRole('heading', { name: 'Sign in' })
    check(
        'signing out in one tab shows the other tab signed out at once',
        await signInScreen.waitFor(SOON).then(
            () => true,
            () => false
        )
    )
    check('and no mail stays in it', (await rowsOf(second).count()) === 0)

    await first.goto(await newLink())
    await first.getByRole('button', { name: 'Sign in' }).click()
    check(
        'signing in again in one tab opens the inbox in the other',
        await rowsOf(second)
            .first()
            .waitFor(SOON)
            .then(
                () => true,
                () => false
            )
    )
    check('and the first shows it too', await shows(rowsOf(first).first()))
    check('no page had an error', problems.length === 0, problems)
})
finish()
