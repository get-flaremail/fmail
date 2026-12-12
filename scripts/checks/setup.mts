// Usage: npm run dev:offline, then node scripts/checks/setup.mts [part …], with no part for all
import { readFileSync } from 'node:fs'
import { WORKER_COMPATIBILITY_DATE, WORKER_MODULE } from '@flaremail/worker/bundle'
import { WORKER_VERSION } from '@flaremail/worker/contract'
import { MAIN_MODULE, workerUploadMetadata } from '@flaremail/worker/setup/cloudflare/upload'
import type { Browser, BrowserContext, Locator, Page, Route } from 'playwright-core'
import { APP, check, eventually, finish, SETUP_URL, shows, withBrowser } from './kit.mts'
import {
    ACCOUNT,
    API,
    chooseDomain,
    chooseFirstPassword,
    control,
    enterToken,
    health,
    mailboxReady,
    mailboxUrl,
    mailboxWorker,
    newContext,
    ONE_DOMAIN_TOKEN,
    releaseId,
    TOKEN,
    WAIT,
    workers,
    ZONE,
} from './stand-in.mts'

const BUDGET = 60
const VISIT_BUDGET = 20
const OPENS_AT =
    /workers\.dev\. You can also open it at inbox\.flaremail\.app, which keeps your accounts in your browser\./u
const NEW_NAME = /^fmail-lumen-test-[a-z0-9]{10}$/u
const RENAMED = 'lumen-mail'
const NEW_SUBDOMAIN = 'mail-moved'

const state = async () => JSON.stringify(await control('state'))
const uploads = async () => {
    const list = await control('uploads')
    return Array.isArray(list) ? list.length : 0
}
const zoneNamed = async (name: string) =>
    JSON.parse(await state()).zones.find((zone: { name: string }) => zone.name === name)

const asOwner = (method: string, path: string, body?: unknown) =>
    fetch(`${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

const CHANGES = /^(?:create|delete|enable|onboard|put|remove|start|update)/u
async function changeCalls() {
    const calls = Object.entries(Object(await control('calls')))
    return JSON.stringify(Object.fromEntries(calls.filter(([name]) => CHANGES.test(name))))
}

const isChecked = async (locator: Locator) =>
    (await locator.count()) === 1 && (await locator.isChecked())

async function fromNothing(context: BrowserContext) {
    const page = await context.newPage()
    let routeRequests = 0
    page.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/')) routeRequests++
    })
    await enterToken(page)
    const picker = page.getByRole('region', { name: 'Choose the domain' })
    check(
        'the domain step says where the mailbox opens, and asks only for the domain and whether it sends',
        (await shows(picker.getByText(OPENS_AT))) &&
            (await picker.getByRole('checkbox').count()) === 0 &&
            (await isChecked(picker.getByRole('radio', { name: 'Send and receive' })))
    )
    await chooseDomain(page)
    check('setup runs from nothing to a ready mailbox', await mailboxReady(page))
    check(
        `one install sends at most ${BUDGET} requests to the setup app's routes`,
        routeRequests <= BUDGET,
        routeRequests
    )
    console.log(`    (it sent ${routeRequests})`)
    await page.screenshot({ path: '.workspace/shots/overview.png', fullPage: true })
    const mailbox = await mailboxUrl()
    check(
        "the mail app is at the Worker's own address, with no domain of its own",
        await shows(
            page
                .getByRole('definition')
                .filter({ hasText: new URL(mailbox).host })
                .first()
        )
    )
    const now = await health()
    check(
        'the mailbox runs this release',
        now?.version === WORKER_VERSION && now.web === releaseId,
        now
    )
    const worker = await mailboxWorker()
    const made = JSON.parse(await state())
    const [zone] = made.zones
    check(
        'the catch-all delivers all mail to the mailbox, and setup makes no other rule',
        zone.rules.length === 0 && zone.catchAll.actions[0]?.value?.[0] === worker.name,
        zone
    )
    check(
        "the mailbox's name is its domain and 10 characters that nobody can guess, and its bucket has the same name",
        NEW_NAME.test(worker.name) &&
            worker.bucket === worker.name &&
            JSON.stringify(made.buckets) === JSON.stringify([worker.name]),
        { worker: worker.name, bucket: worker.bucket, buckets: made.buckets }
    )

    const [mail] = await Promise.all([
        context.waitForEvent('page'),
        page.getByRole('link', { name: 'Open your mailbox' }).click(),
    ])
    const policy = (await mail.request.get(`${mailbox}/inbox`)).headers()['content-security-policy']
    check(
        "the mail app's files come with the headers of its release",
        policy?.startsWith("default-src 'self'") === true && policy.includes("form-action 'none'"),
        policy
    )
    await mail.getByRole('button', { name: 'Sign in' }).click()
    check(
        'the button signs this browser in to the installed app, where the owner chooses a username and password',
        await shows(mail.getByRole('heading', { name: 'Choose a username and password' }))
    )
    await chooseFirstPassword(mail)
    const first = mail.getByRole('heading', { name: 'Add your first address' })
    check('then the app asks for the first address', await shows(first))
    await mail.getByRole('textbox', { name: 'Address' }).fill('me')
    await mail.getByRole('button', { name: 'Add the address' }).click()
    const welcome = mail
        .getByRole('list', { name: 'Conversations' })
        .getByRole('listitem')
        .filter({ hasText: 'Welcome to FlareMail' })
    check('the inbox follows, with a welcome message', await shows(welcome))
    await mail.goto(`${mailbox}/settings/addresses`)
    const signature = mail
        .getByRole('region', { name: 'me@lumen.test' })
        .getByRole('textbox', { name: 'Signature' })
    check(
        'the address signs with the line about FlareMail',
        (await shows(signature)) && (await signature.inputValue()) === 'Sent with FlareMail.app'
    )
    await mail.close()

    const forOurHost = page.getByRole('link', { name: 'Open at inbox.flaremail.app' })
    const href = (await shows(forOurHost)) ? ((await forOurHost.getAttribute('href')) ?? '') : ''
    const browser = context.browser()
    if (!browser) throw new Error('The context has no browser')
    const elsewhere = await browser.newContext()
    const other = await elsewhere.newPage()
    await other.goto(`${mailbox}/pair#${href.split('/').at(-1)}`)
    await other.getByRole('button', { name: 'Sign in' }).click()
    check(
        'the panel also opens the mailbox at inbox.flaremail.app, with a code of its own',
        href.startsWith(`https://inbox.flaremail.app/pair#${new URL(mailbox).host}/`) &&
            (await shows(other.getByRole('list', { name: 'Conversations' }))),
        href
    )
    await elsewhere.close()
    return page
}

async function secondRun(page: Page) {
    const before = { state: await state(), uploads: await uploads() }
    let routeRequests = 0
    const count = (request: { url: () => string }) => {
        if (new URL(request.url()).pathname.startsWith('/api/')) routeRequests++
    }
    page.on('request', count)
    await page.reload()
    await page.getByRole('heading', { name: 'Your mailbox is ready' }).waitFor(WAIT)
    page.off('request', count)
    check(
        'a second run changes nothing in the account',
        (await state()) === before.state && (await uploads()) === before.uploads
    )
    check(
        `a later visit sends at most ${VISIT_BUDGET} requests to the setup app's routes`,
        routeRequests <= VISIT_BUDGET,
        routeRequests
    )
    console.log(`    (it sent ${routeRequests})`)
}

async function manage(page: Page) {
    const domain = page.getByRole('region', { name: 'Domain' })
    const status = (name: string) => domain.locator(`dt:text-is("${name}") + dd`)
    check(
        'the domain shows that receiving is on, and that all mail comes to the mailbox',
        (await shows(status('Receiving').getByText('On'))) &&
            (await shows(status('All mail').getByText('Comes to this mailbox')))
    )
    check(
        'Tell a friend comes first',
        (await page.getByRole('heading', { level: 2 }).first().textContent()) === 'Tell a friend'
    )
    await page.screenshot({ path: '.workspace/shots/manage-domain.png', fullPage: true })

    await page.getByRole('textbox', { name: 'Address to verify' }).fill('friend@example.com')
    await page
        .getByRole('region', { name: 'Recipients' })
        .getByRole('button', { name: 'Add', exact: true })
        .click()
    const friend = page
        .getByRole('list', { name: 'Verified addresses' })
        .getByRole('listitem')
        .filter({ hasText: 'friend@example.com' })
    check(
        'a recipient can be added, and waits for its link',
        await shows(friend.getByText('Waiting for its link'))
    )
    await page.screenshot({ path: '.workspace/shots/manage-recipients.png', fullPage: true })
    await friend.getByRole('button', { name: 'Remove' }).click()
    check('and removed again', await eventually(async () => (await friend.count()) === 0, 15_000))

    check('usage shows the counts of today', await shows(page.getByText('Worker requests today')))
    await page.screenshot({ path: '.workspace/shots/manage-usage.png', fullPage: true })
}

async function remove(page: Page, initial: string) {
    await page.getByRole('button', { name: 'Remove the mailbox' }).click()
    await page.screenshot({ path: '.workspace/shots/remove.png', fullPage: true })
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    const removed = page.getByRole('heading', { name: 'Your mailbox is removed' })
    check(
        'removal finishes',
        await removed.waitFor(WAIT).then(
            () => true,
            () => false
        )
    )
    check(
        'removal leaves the account as it was before setup',
        (await state()) === initial,
        await state()
    )
}

async function midway(context: BrowserContext) {
    const page = await context.newPage()
    await enterToken(page)
    await chooseDomain(page)
    await page.getByText('Turning on Email Routing for lumen.test').waitFor(WAIT)
    const other = await context.newPage()
    await other.goto(APP)
    check(
        'a second tab waits while setup runs in the first',
        await shows(other.getByRole('heading', { name: 'Setup runs in another tab' }))
    )
    await other.close()
    await page.reload()
    check('a reload in the middle continues', await mailboxReady(page))
    const now = JSON.parse(await state())
    check(
        'and makes one mailbox',
        now.workers.length === 1 && now.buckets.length === 1 && now.zones[0].rules.length === 0,
        now
    )
    return page
}

async function phoneMailbox(module: string, compatibilityDate: string) {
    await asOwner('POST', `/accounts/${ACCOUNT}/r2/buckets`, { name: 'cloudflare-mail' })
    const metadata = {
        main_module: 'index.js',
        compatibility_date: compatibilityDate,
        bindings: [
            { type: 'durable_object_namespace', name: 'MAILBOX', class_name: 'Mailbox' },
            { type: 'r2_bucket', name: 'BLOBS', bucket_name: 'cloudflare-mail' },
            { type: 'send_email', name: 'EMAIL' },
            { type: 'secret_text', name: 'SIGNING_KEY', text: 'phone-signing-key-0123456789' },
        ],
        migrations: { new_tag: 'v1', new_sqlite_classes: ['Mailbox'] },
    }
    const form = new FormData()
    form.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
    form.set('index.js', new File([module], 'index.js', { type: 'application/javascript+module' }))
    await fetch(`${API}/accounts/${ACCOUNT}/workers/scripts/cloudflare-mail`, {
        method: 'PUT',
        body: form,
        headers: { authorization: `Bearer ${TOKEN}` },
    })
    await asOwner('PUT', `/accounts/${ACCOUNT}/workers/subdomain`, { subdomain: 'mail-phone' })
    await asOwner('POST', `/accounts/${ACCOUNT}/workers/scripts/cloudflare-mail/subdomain`, {
        enabled: true,
    })
    await asOwner('POST', `/zones/${ZONE}/email/routing/dns`, { name: 'lumen.test' })
    await asOwner('POST', `/zones/${ZONE}/email/routing/rules`, {
        name: 'FlareMail app',
        enabled: true,
        matchers: [{ type: 'literal', field: 'to', value: 'me@lumen.test' }],
        actions: [{ type: 'worker', value: ['cloudflare-mail'] }],
    })
}

async function olderMailbox(context: BrowserContext) {
    const released = JSON.parse(readFileSync('worker/testing/released/worker.json', 'utf8'))
    await phoneMailbox(
        readFileSync('worker/testing/released/worker.js', 'utf8'),
        released.compatibilityDate ?? WORKER_COMPATIBILITY_DATE
    )
    check(
        'the phone app made a mailbox with Worker 12',
        await eventually(async () => (await health())?.version === 12, 30_000)
    )
    const page = await context.newPage()
    await enterToken(page)
    await mailboxReady(page)
    const now = await health()
    check(
        'an older mailbox is upgraded, with the web app',
        now?.version === WORKER_VERSION && now.web === releaseId,
        now
    )
    const home = await fetch(`${await mailboxUrl()}/`, { headers: { accept: 'text/html' } })
    check('and serves the mail app', home.ok && (await home.text()).includes('<div id="root">'))
    await page.close()
}

async function newerMailbox(context: BrowserContext) {
    await phoneMailbox(
        WORKER_MODULE.replace(`WORKER_VERSION = ${WORKER_VERSION}`, 'WORKER_VERSION = 99'),
        WORKER_COMPATIBILITY_DATE
    )
    await eventually(async () => (await health())?.version === 99, 30_000)
    const before = await uploads()
    const page = await context.newPage()
    await enterToken(page)
    await mailboxReady(page)
    check(
        'a newer mailbox is left alone',
        (await uploads()) === before && (await health())?.version === 99
    )
    check('and the setup app shows its version', await shows(page.getByText('Version 99')))
    await page.close()
}

async function busyDay(context: BrowserContext) {
    const page = await context.newPage()
    await page.route('**/api/**', (route) =>
        route.fulfill({ status: 429, contentType: 'text/plain', body: 'error code: 1027' })
    )
    await page.goto(APP)
    check(
        'on a day when the routes are used up, setup says so',
        await shows(page.getByRole('heading', { name: 'Setup is busy today' }))
    )
    check('and when it works again', await shows(page.getByText('midnight UTC')))
    check(
        'and offers the two other ways',
        (await shows(page.getByRole('link', { name: 'FlareMail phone app' }))) &&
            (await shows(page.getByText('npm run setup')))
    )
    await page.close()
}

async function putOtherRelease() {
    const { name, bucket } = await mailboxWorker()
    if (!bucket) throw new Error('The mailbox has no bucket')
    const metadata = workerUploadMetadata({
        compatibilityDate: WORKER_COMPATIBILITY_DATE,
        bucket,
        firstInstall: null,
        pushUrl: undefined,
        web: null,
    })
    metadata.bindings.push({ type: 'plain_text', name: 'WEB_RELEASE', text: 'f'.repeat(16) })
    const form = new FormData()
    form.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
    form.set(
        MAIN_MODULE,
        new File([WORKER_MODULE], MAIN_MODULE, { type: 'application/javascript+module' })
    )
    const response = await fetch(`${API}/accounts/${ACCOUNT}/workers/scripts/${name}`, {
        method: 'PUT',
        body: form,
        headers: { authorization: `Bearer ${TOKEN}` },
    })
    if (!response.ok) throw new Error(`The stand-in refused the upload (${response.status})`)
}

async function copyRecipient(page: Page, context: BrowserContext) {
    const to = 'backup@elsewhere.test'
    const mail = await context.newPage()
    await mail.goto(`${await mailboxUrl()}/inbox`)
    const set = await mail.evaluate(async (address) => {
        const mailbox = await (await fetch('/v1/mailbox')).json()
        const response = await fetch(`/v1/copies/*@${mailbox.domains[0]}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ to: address }),
        })
        return { status: response.status, domain: mailbox.domains[0] }
    }, to)
    await page.reload()
    const recipients = page.getByRole('region', { name: 'Recipients' })
    const waiting = recipients
        .getByRole('list', { name: 'Copies to verify' })
        .getByRole('listitem')
        .filter({ hasText: to })
    const shown = await shows(waiting)
    check(
        "setup lists a copy's address that Cloudflare does not know",
        set.status === 200 && shown,
        set
    )
    if (shown) await waiting.getByRole('button', { name: 'Send the link' }).click()
    const listed = recipients
        .getByRole('list', { name: 'Verified addresses' })
        .getByRole('listitem')
        .filter({ hasText: to })
    check(
        'and asks Cloudflare to send it the link',
        shown &&
            (await shows(listed.getByText('Waiting for its link'))) &&
            (await eventually(async () => (await waiting.count()) === 0))
    )
    if (shown) await listed.getByRole('button', { name: 'Remove' }).click()
    await mail.evaluate(
        async (domain) => fetch(`/v1/copies/*@${domain}`, { method: 'DELETE' }),
        set.domain
    )
    await mail.close()
}

async function upgradeNotice(page: Page, context: BrowserContext) {
    const mail = await context.newPage()
    const upgrade = async () => mail.evaluate(async () => (await fetch('/v1/upgrade')).json())
    await mail.goto(`${await mailboxUrl()}/inbox`)
    const before = await upgrade()
    await putOtherRelease()
    await mail.reload()
    const middle = await upgrade()
    check(
        "a mailbox with another release than setup's learns of the upgrade",
        before?.available === false && middle?.available === true,
        { before, middle }
    )
    const link = mail.getByRole('link', { name: 'Open setup to upgrade to the latest version' })
    check(
        'the mail app offers setup to an owner',
        (await shows(link)) && (await link.getAttribute('href')) === `${SETUP_URL}/`
    )
    await page.reload()
    await page.getByRole('heading', { name: 'Your mailbox is ready' }).waitFor(WAIT)
    const after = await upgrade()
    check('setup installs its release, and the mailbox knows it', after?.available === false, after)
    // Headless Helium tells no tab that it came to the front, so the check sends what a browser sends
    await mail.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    )
    check(
        'when the owner comes back to the open mail app, the offer goes',
        await eventually(async () => !(await link.isVisible()))
    )
    await mail.close()
}

async function afterRename(context: BrowserContext) {
    const { name } = await mailboxWorker()
    await control(`rename?from=${name}&to=${RENAMED}`, 'POST')
    const page = await context.newPage()
    await enterToken(page)
    const ready = page.getByRole('heading', { name: 'Your mailbox is ready' })
    const picker = page.getByRole('heading', { name: 'Choose the domain' })
    await ready.or(picker).waitFor(WAIT)
    const asked = await picker.isVisible()
    if (asked) {
        await chooseDomain(page)
        await mailboxReady(page)
    }
    const owner = page.getByRole('definition').filter({ hasText: 'me@lumen.test' })
    check(
        'after a rename of its Worker, setup in a new browser opens the same mailbox, without asking for the domain',
        !asked && (await shows(owner)),
        { asked }
    )
    const now = JSON.parse(await state())
    check(
        'and the account still has one mailbox',
        JSON.stringify(now.workers) === JSON.stringify([RENAMED]) && now.buckets.length === 1,
        { workers: now.workers, buckets: now.buckets }
    )
    return page
}

async function afterNewSubdomain(page: Page) {
    const before = await mailboxUrl()
    await control(`subdomain?name=${NEW_SUBDOMAIN}`, 'POST')
    const after = await mailboxUrl()
    const old = await fetch(`${before}/v1/health`)
    await page.reload()
    const ready = await mailboxReady(page)
    const shown = page.getByRole('definition').filter({ hasText: new URL(after).host })
    const owner = page.getByRole('definition').filter({ hasText: 'me@lumen.test' })
    const link = page.getByRole('link', { name: 'Open your mailbox' })
    const href = (await shows(link)) ? await link.getAttribute('href') : null
    check(
        "after the account's workers.dev name changes, setup opens the mailbox at its new address",
        ready &&
            old.status === 404 &&
            (await shows(shown)) &&
            (await shows(owner)) &&
            href?.startsWith(`${after}/pair#`) === true,
        { ready, before, after, old: old.status, href }
    )
}

async function oneDomain(context: BrowserContext) {
    const page = await context.newPage()
    await page.goto(APP)
    await page.getByRole('textbox', { name: 'API token' }).fill(ONE_DOMAIN_TOKEN)
    await page.keyboard.press('Enter')
    const picker = page.getByRole('region', { name: 'Choose the domain' })
    await page.getByRole('heading', { name: 'Your mailbox is ready' }).or(picker).waitFor(WAIT)
    const asked = await picker.isVisible()
    check(
        'a token that can use one domain has it chosen, and asks whether it sends',
        asked &&
            (await isChecked(picker.getByRole('radio', { name: 'lumen.test' }))) &&
            (await isChecked(picker.getByRole('radio', { name: 'Send and receive' })))
    )
    if (asked) await picker.getByRole('button', { name: 'Continue' }).click()
    await mailboxReady(page)
    const lumen = await zoneNamed('lumen.test')
    const [worker] = await workers()
    check(
        'and goes on with it',
        worker !== undefined && lumen?.catchAll.actions[0]?.value?.[0] === worker.name,
        lumen
    )
    await page.close()
}

// A new account has R2 off. Cloudflare answers its calls with 403 and code 10042.
async function r2Off(context: BrowserContext) {
    await control('r2?on=false', 'POST')
    const page = await context.newPage()
    await enterToken(page)
    await chooseDomain(page)
    check(
        'with R2 off, setup asks to turn it on',
        await shows(page.getByRole('heading', { name: 'Turn on R2' })),
        await page.getByRole('heading', { level: 2 }).allTextContents()
    )
    await control('r2?on=true', 'POST')
    await page.getByRole('button', { name: 'Check again' }).click()
    check('and goes on once it is on', await mailboxReady(page))
    await page.close()
}

const SECOND_PAGE_RULE = 'old@lumen.test'

// Cloudflare lists zones, rules and verified addresses in pages of 50
async function secondPages(context: BrowserContext) {
    await control('fill?zones=55&rules=55&destinations=55', 'POST')
    const filled = await state()
    const page = await context.newPage()
    await enterToken(page)
    const lumen = page.getByRole('radio', { name: 'lumen.test' })
    check('a domain on the second page of zones can be chosen', await shows(lumen))
    if (!(await lumen.isVisible())) {
        await page.close()
        return
    }
    await lumen.check()
    await page.getByRole('button', { name: 'Continue' }).click()
    check('and setup makes its mailbox there', await mailboxReady(page))
    const verified = page.getByRole('list', { name: 'Verified addresses' })
    check(
        'a verified address on the second page shows among the recipients',
        await shows(verified.getByText('filler-0@example.test'))
    )
    const { name } = await mailboxWorker()
    await asOwner('POST', `/zones/${ZONE}/email/routing/rules`, {
        name: 'FlareMail app',
        enabled: true,
        matchers: [{ type: 'literal', field: 'to', value: SECOND_PAGE_RULE }],
        actions: [{ type: 'worker', value: [name] }],
    })
    await remove(page, filled)
    check(
        "removal also finds the mailbox's rule on the second page of rules",
        !(await state()).includes(SECOND_PAGE_RULE)
    )
    await page.close()
}

async function ownRequestOffline(context: BrowserContext) {
    const page = await context.newPage()
    await page.route('**/api/worker', (route) => route.abort('internetdisconnected'))
    await enterToken(page)
    await chooseDomain(page)
    check(
        "the setup app's own request says that the browser is offline",
        await page
            .getByText('This browser is offline')
            .waitFor(WAIT)
            .then(
                () => true,
                () => false
            ),
        await page.getByRole('heading', { level: 2 }).allTextContents()
    )
    await page.unroute('**/api/worker')
    check('and setup goes on by itself when it is back', await mailboxReady(page))
    await page.close()
}

const RELEASE_FILE = /\/release\/[0-9a-f]{32}$/u

async function staleRelease(context: BrowserContext) {
    const page = await context.newPage()
    const gone = (route: Route) =>
        route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html>Not found' })
    await page.route(RELEASE_FILE, gone)
    await enterToken(page)
    await chooseDomain(page)
    const updated = page.getByText('The setup app was updated while this page was open')
    check(
        'setup uploads no file that is not of the release, and says why it stopped',
        await updated.waitFor(WAIT).then(
            () => true,
            () => false
        ),
        await page.getByRole('heading', { level: 2 }).allTextContents()
    )
    await page.unroute(RELEASE_FILE, gone)
    await page.getByRole('button', { name: 'Try again' }).click()
    check('and Try again finishes with the release', await mailboxReady(page))
    const home = await fetch(`${await mailboxUrl()}/`, { headers: { accept: 'text/html' } })
    check('the mailbox serves the mail app', (await home.text()).includes('<div id="root">'))
    await page.close()
}

async function upgradeNeverDone(context: BrowserContext) {
    await phoneMailbox(
        WORKER_MODULE.replace(`WORKER_VERSION = ${WORKER_VERSION}`, 'WORKER_VERSION = 14'),
        WORKER_COMPATIBILITY_DATE
    )
    await eventually(async () => (await health())?.version === 14, 30_000)
    const page = await context.newPage()
    await page.route('**/v1/health', (route) =>
        route.fulfill({ json: { app: 'cloudflare-mail', version: 14, web: null } })
    )
    await enterToken(page)
    const stopped = page.getByText('did not start its new version')
    check(
        'an upgrade that does not report the new version in time stops setup',
        await stopped.waitFor({ timeout: 150_000 }).then(
            () => true,
            () => false
        ),
        await page.getByRole('heading', { level: 2 }).allTextContents()
    )
    await page.close()
}

const STUDIO = 'd'.repeat(32)
const FORWARDED = 'old@elsewhere.test'
const MOVED = 'new@elsewhere.test'

const forwardAll = (to: string) => ({
    name: '',
    enabled: true,
    matchers: [{ type: 'all' }],
    actions: [{ type: 'forward', value: [to] }],
})

async function domainQuestions(context: BrowserContext) {
    await asOwner('POST', `/zones/${STUDIO}/dns_records`, {
        type: 'MX',
        name: 'studio.test',
        content: 'aspmx.l.google.com',
        priority: 1,
    })
    await asOwner('PUT', `/zones/${ZONE}/email/routing/rules/catch_all`, forwardAll(FORWARDED))
    const before = await changeCalls()
    const page = await context.newPage()
    await enterToken(page)
    const picker = page.getByRole('region', { name: 'Choose the domain' })
    await picker.waitFor(WAIT)
    check(
        'a domain whose mail goes to another provider cannot be chosen, and the list says where its mail goes',
        (await shows(picker.getByText('Its mail goes to Google Workspace.'))) &&
            (await picker.getByRole('radio', { name: 'studio.test' }).count()) === 0
    )
    await chooseDomain(page)
    const question = page.getByRole('heading', { name: 'lumen.test has a catch-all rule' })
    const asked = await question.waitFor(WAIT).then(
        () => true,
        () => false
    )
    const made = await changeCalls()
    check(
        "the catch-all's question comes at the domain step, before setup changes anything",
        asked && made === before,
        { before, made }
    )
    if (!asked) {
        await page.close()
        return
    }
    await page.getByRole('button', { name: 'Deliver it to the mailbox', exact: true }).click()
    check('then setup makes the mailbox', await mailboxReady(page))
    await asOwner('PUT', `/zones/${ZONE}/email/routing/rules/catch_all`, forwardAll(MOVED))
    await page.reload()
    await mailboxReady(page)
    const lumen = await zoneNamed('lumen.test')
    check(
        'a later visit leaves a catch-all that the owner changed in the dashboard',
        lumen?.catchAll.actions[0]?.value?.[0] === MOVED,
        lumen?.catchAll
    )
    const domain = page.getByRole('region', { name: 'Domain' })
    check(
        'and the Domain section offers to deliver all mail to the mailbox again',
        await shows(domain.getByRole('button', { name: 'Deliver all mail here' }))
    )
    await page.close()
}

async function receiveOnly(context: BrowserContext) {
    const page = await context.newPage()
    await enterToken(page)
    await page.getByRole('heading', { name: 'Choose the domain' }).waitFor(WAIT)
    const option = page.getByRole('radio', { name: 'Receive only' })
    const offered = await shows(option)
    check('the domain step offers to receive only', offered)
    if (!offered) {
        await page.close()
        return
    }
    await page.getByRole('radio', { name: 'lumen.test' }).check()
    await option.check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await mailboxReady(page)
    const lumen = await zoneNamed('lumen.test')
    check(
        '"Receive only" leaves sending off, and the last screen says so',
        lumen?.sending.length === 0 &&
            (await shows(page.getByText('Mail is not sent from lumen.test'))),
        lumen?.sending
    )
    await page.close()
}

const DELETE_MAIL = /^Delete the mail/u

async function startRemoval(page: Page, deleteMail: boolean) {
    await page.getByRole('checkbox', { name: DELETE_MAIL }).setChecked(deleteMail)
    await page.getByRole('button', { name: 'Remove the mailbox' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
}

async function keepMail(context: BrowserContext) {
    const page = await context.newPage()
    await enterToken(page)
    await chooseDomain(page)
    await mailboxReady(page)
    const { name, url } = await mailboxWorker()
    await startRemoval(page, false)
    await page.getByRole('heading', { name: 'Your mailbox is removed' }).waitFor(WAIT)
    const now = JSON.parse(await state())
    check(
        'removal that keeps the mail keeps the mailbox, with its Worker and its storage',
        now.workers.includes(name) && now.buckets.includes(name),
        { workers: now.workers, buckets: now.buckets }
    )
    const lumen = await zoneNamed('lumen.test')
    check(
        'and mail for the domain goes where it went before',
        lumen?.catchAll.enabled === false && lumen.catchAll.actions[0]?.type === 'drop',
        lumen?.catchAll
    )
    const home = url ? await fetch(`${url}/`, { headers: { accept: 'text/html' } }) : null
    check(
        'and the kept mailbox still opens',
        home?.ok === true && (await home.text()).includes('<div id="root">')
    )
    await page.getByRole('button', { name: 'Set up a new mailbox' }).click()
    await chooseDomain(page)
    check('a later setup connects the kept mailbox to the domain again', await mailboxReady(page))
    const after = await workers()
    check(
        'and makes no second mailbox',
        after.length === 1 && after[0]?.name === name,
        after.map((worker) => worker.name)
    )
    await page.close()
}

const BUCKET = /\/api\/cloudflare\/accounts\/[0-9a-f]{32}\/r2\/buckets\/[\w-]+$/u

async function unfinishedRemoval(context: BrowserContext, initial: string) {
    const page = await context.newPage()
    await enterToken(page)
    await chooseDomain(page)
    await mailboxReady(page)
    const refuse = (route: Route) =>
        route.request().method() === 'DELETE'
            ? route.fulfill({
                  status: 500,
                  json: {
                      success: false,
                      errors: [{ code: 10_001, message: 'The bucket could not be deleted.' }],
                      messages: [],
                      result: null,
                  },
              })
            : route.fallback()
    await page.route(BUCKET, refuse)
    await startRemoval(page, true)
    const stopped = await page
        .getByRole('alert')
        .filter({ hasText: 'The bucket could not be deleted.' })
        .waitFor(WAIT)
        .then(
            () => true,
            () => false
        )
    await page.unroute(BUCKET, refuse)
    await page.reload()
    const finish = page.getByRole('button', { name: 'Finish removing' })
    await finish.or(page.getByRole('heading', { name: 'Your mailbox is ready' })).waitFor(WAIT)
    const offered = await finish.isVisible()
    const left = await workers()
    check(
        'a reload after a removal that stopped offers to finish it, and installs nothing',
        stopped && offered && left.length === 0,
        { stopped, offered, workers: left.map((worker) => worker.name) }
    )
    if (offered) {
        await finish.click()
        await page.getByRole('heading', { name: 'Your mailbox is removed' }).waitFor(WAIT)
    }
    check(
        'finishing leaves the account as it was before setup',
        (await state()) === initial,
        await state()
    )
    await page.close()
}

async function retryInOneTab(context: BrowserContext) {
    const first = await context.newPage()
    await enterToken(first)
    await chooseDomain(first)
    const offline = (route: Route) => route.abort('internetdisconnected')
    await first.route('**/api/**', offline)
    await first.getByText('This browser is offline').waitFor(WAIT)
    const second = await context.newPage()
    const slow = async (route: Route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await route.fallback()
    }
    await second.route('**/api/**', slow)
    await second.goto(APP)
    await second.getByRole('list', { name: 'Steps' }).waitFor(WAIT)
    await first.unroute('**/api/**', offline)
    check(
        'a retry after a wait waits while setup runs in another tab',
        await first
            .getByRole('heading', { name: 'Setup runs in another tab' })
            .waitFor({ timeout: 30_000 })
            .then(
                () => true,
                () => false
            )
    )
    await second.unroute('**/api/**', slow)
    const ready = (await mailboxReady(second)) && (await mailboxReady(first))
    const made = await workers()
    check(
        'and both tabs end with the same mailbox',
        ready && made.length === 1,
        made.map((worker) => worker.name)
    )
    await first.close()
    await second.close()
}

const ZONES = /\/api\/cloudflare\/zones(?:\?|$)/u

async function newToken(context: BrowserContext) {
    const page = await context.newPage()
    const refuse = (route: Route) =>
        route.fulfill({
            status: 403,
            json: {
                success: false,
                errors: [{ code: 9109, message: 'Unauthorized to access requested resource' }],
                messages: [],
                result: null,
            },
        })
    await page.route(ZONES, refuse)
    await enterToken(page)
    const missing = page.getByRole('heading', { name: 'A permission is missing' })
    await missing.waitFor(WAIT)
    await page.unroute(ZONES, refuse)
    await page.getByRole('button', { name: 'Enter a new token' }).click()
    await page.getByRole('textbox', { name: 'API token' }).fill(TOKEN)
    await page.keyboard.press('Enter')
    const picker = page.getByRole('heading', { name: 'Choose the domain' })
    await picker.or(missing).waitFor(WAIT)
    check(
        'a new token runs setup again',
        await picker.isVisible(),
        await page.getByRole('heading', { level: 2 }).allTextContents()
    )
    await page.close()
}

type Part = (browser: Browser, problems: string[], initial: string) => Promise<void>

async function inContext(
    browser: Browser,
    problems: string[],
    run: (c: BrowserContext) => unknown
) {
    const context = await newContext(browser, problems)
    await run(context)
    await context.close()
}

const PARTS: Record<string, Part> = {
    install: async (browser, problems, initial) => {
        const first = await newContext(browser, problems)
        const page = await fromNothing(first)
        await secondRun(page)
        await manage(page)
        await copyRecipient(page, first)
        await upgradeNotice(page, first)
        await first.close()
        await inContext(browser, problems, async (later) => {
            const renamed = await afterRename(later)
            await afterNewSubdomain(renamed)
            await remove(renamed, initial)
        })
    },
    midway: (browser, problems, initial) =>
        inContext(browser, problems, async (context) => remove(await midway(context), initial)),
    older: (browser, problems) => inContext(browser, problems, olderMailbox),
    newer: (browser, problems) =>
        inContext(browser, problems, async (context) => {
            await newerMailbox(context)
            await busyDay(context)
        }),
    'one-domain': (browser, problems) => inContext(browser, problems, oneDomain),
    'r2-off': (browser, problems) => inContext(browser, problems, r2Off),
    pages: (browser, problems) => inContext(browser, problems, secondPages),
    offline: (browser, problems) => inContext(browser, problems, ownRequestOffline),
    release: (browser, problems) => inContext(browser, problems, staleRelease),
    upgrade: (browser, problems) => inContext(browser, problems, upgradeNeverDone),
    questions: (browser, problems) => inContext(browser, problems, domainQuestions),
    'receive-only': (browser, problems) => inContext(browser, problems, receiveOnly),
    'keep-mail': (browser, problems) => inContext(browser, problems, keepMail),
    'finish-removing': (browser, problems, initial) =>
        inContext(browser, problems, (context) => unfinishedRemoval(context, initial)),
    tabs: (browser, problems) => inContext(browser, problems, retryInOneTab),
    'new-token': (browser, problems) => inContext(browser, problems, newToken),
}

const chosen = process.argv.slice(2)
const unknown = chosen.filter((name) => !(name in PARTS))
if (unknown.length > 0) throw new Error(`No such part: ${unknown.join(', ')}`)

await control('reset', 'POST')
const initial = await state()

await withBrowser(async (browser) => {
    const problems: string[] = []
    for (const [name, part] of Object.entries(PARTS)) {
        if (chosen.length > 0 && !chosen.includes(name)) continue
        console.log(`\n${name}`)
        // biome-ignore lint/performance/noAwaitInLoops: the parts share the stand-in, one at a time
        await control('reset', 'POST')
        await part(browser, problems, initial)
    }
    check('no page had an error', problems.length === 0, problems)
})

await control('reset', 'POST')
finish()
