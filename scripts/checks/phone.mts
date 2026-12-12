// Usage: npm run dev:offline, then node scripts/checks/phone.mts. The phone app's Metro needs
// EXPO_PUBLIC_CLOUDFLARE_API=http://localhost:8788/client/v4 and EXPO_PUBLIC_WORKERS_DEV=localhost:8801.
import {
    WORKER_BUNDLE_VERSION,
    WORKER_COMPATIBILITY_DATE,
    WORKER_MODULE,
} from '@flaremail/worker/bundle'
import { MAIN_MODULE, workerUploadMetadata } from '@flaremail/worker/setup/cloudflare/upload'
import type { BrowserContext, Page } from 'playwright-core'
import * as z from 'zod/mini'
import { offlineWorkerOf, WORKERS_DEV_PORT } from '../../setup/src/lib/offline.ts'
import { check, eventually, finish, withBrowser } from './kit.mts'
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
    releaseId,
    TOKEN,
} from './stand-in.mts'

const OLDER = WORKER_BUNDLE_VERSION - 1
const PHONE_WAIT = 20 * 60_000
const PHONE = /\((?:ios|android)\)$/u

const servedSchema = z.array(
    z.object({
        worker: z.string(),
        method: z.string(),
        path: z.string(),
        agent: z.string(),
        session: z.string(),
    })
)

async function fromPhone(worker: string) {
    const served = servedSchema.parse(await control('served'))
    return served.filter((each) => each.worker === worker && PHONE.test(each.agent))
}

// The phone app reaches a Worker of the stand-in at localhost:8801/@<name>.<subdomain>, as iOS lets
// it reach only localhost without TLS
async function phoneAddress() {
    const address = offlineWorkerOf(new URL(await mailboxUrl()).host)
    if (!address) throw new Error('The mailbox has no address')
    return `http://localhost:${WORKERS_DEV_PORT}/@${address.name}.${address.subdomain}`
}

async function memberInvitation(context: BrowserContext, page: Page) {
    const [mail] = await Promise.all([
        context.waitForEvent('page'),
        page.getByRole('link', { name: 'Open your mailbox' }).click(),
    ])
    await mail.getByRole('button', { name: 'Sign in' }).click()
    await chooseFirstPassword(mail)
    await mail.getByRole('textbox', { name: 'Address' }).fill('me')
    await mail.getByRole('button', { name: 'Add the address' }).click()
    await mail.getByRole('list', { name: 'Conversations' }).waitFor()
    return mail.evaluate(async () => {
        const post = async (path: string, body: unknown) => {
            const answer = await fetch(path, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
            })
            return answer.json()
        }
        const person = await post('/v1/people', {
            name: 'Robin Park',
            username: 'robin',
            role: 'member',
            addresses: ['me@lumen.test'],
        })
        const invite = await post('/v1/codes', { kind: 'invite', userId: person.id })
        return String(invite.code)
    })
}

async function servesMailApp() {
    const page = await fetch(`${await mailboxUrl()}/inbox`, { headers: { accept: 'text/html' } })
    const policy = page.headers.get('content-security-policy') ?? ''
    return (
        page.ok &&
        policy.includes("frame-ancestors 'none'") &&
        (await page.text()).includes('<div id="root">')
    )
}

async function lastUpload() {
    const list = await control('uploads')
    const last: unknown = Array.isArray(list) ? list.at(-1) : null
    return Object(Reflect.get(Object(last), 'metadata'))
}

async function putOlderWorker() {
    const { name, bucket } = await mailboxWorker()
    if (!bucket) throw new Error('The mailbox has no bucket')
    const metadata = workerUploadMetadata({
        compatibilityDate: WORKER_COMPATIBILITY_DATE,
        bucket,
        firstInstall: null,
        pushUrl: undefined,
        web: null,
    })
    const module = WORKER_MODULE.replace(
        `WORKER_VERSION = ${WORKER_BUNDLE_VERSION}`,
        `WORKER_VERSION = ${OLDER}`
    )
    const form = new FormData()
    form.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
    form.set(
        MAIN_MODULE,
        new File([module], MAIN_MODULE, { type: 'application/javascript+module' })
    )
    const response = await fetch(`${API}/accounts/${ACCOUNT}/workers/scripts/${name}`, {
        method: 'PUT',
        body: form,
        headers: { authorization: `Bearer ${TOKEN}` },
    })
    if (!response.ok) throw new Error(`The stand-in refused the older Worker (${response.status})`)
}

await control('reset', 'POST')
let invitation = ''
await withBrowser(async (browser) => {
    const problems: string[] = []
    const context = await newContext(browser, problems)
    const page = await context.newPage()
    await enterToken(page)
    await chooseDomain(page)
    check('the setup app makes a mailbox', await mailboxReady(page))
    invitation = await memberInvitation(context, page)
    check('no page had an error', problems.length === 0, problems)
})
check('with the web app', (await health())?.web === releaseId && (await servesMailApp()))

await putOlderWorker()
check(
    `the mailbox now has Worker ${OLDER}`,
    await eventually(async () => (await health())?.version === OLDER, 60_000)
)
check('and still the web app', (await health())?.web === releaseId && (await servesMailApp()))

console.log(`The mailbox is at ${await mailboxUrl()}.`)
console.log(`Run setup in the phone app now. The check waits ${PHONE_WAIT / 60_000} minutes.`)
check(
    `the phone app upgrades it to Worker ${WORKER_BUNDLE_VERSION}`,
    await eventually(async () => (await health())?.version === WORKER_BUNDLE_VERSION, PHONE_WAIT)
)
const upload = await lastUpload()
check(
    'its upload keeps the files and sends none',
    upload.keep_assets === true && upload.assets === undefined,
    upload
)
check('the mailbox keeps the release of the web app', (await health())?.web === releaseId)
check("and serves the web app's files", await servesMailApp())

const first = (await mailboxWorker()).name
console.log(
    `Now sign in on the phone with this invitation, from Add Another Account: ${await phoneAddress()}/pair#${invitation}`
)
check(
    'a member signs in on the phone',
    await eventually(async () => {
        const calls = await fromPhone(first)
        const posted = calls.findIndex(
            (each) => each.method === 'POST' && each.path === '/v1/session'
        )
        if (posted < 0) return false
        const before = new Set(calls.slice(0, posted).map((each) => each.session))
        return calls.slice(posted + 1).some((each) => each.session && !before.has(each.session))
    }, PHONE_WAIT)
)

const renamed = 'lumen-mail'
await control(`rename?from=${first}&to=${renamed}`, 'POST')
console.log(`The owner renamed the Worker. It is now at ${await mailboxUrl()}.`)
console.log('Pull down the inbox in the phone app.')
check(
    "after a rename, the phone app reads the mailbox at its new address, for both of the phone's accounts",
    await eventually(async () => {
        const sessions = new Set((await fromPhone(renamed)).map((each) => each.session))
        sessions.delete('')
        return sessions.size >= 2
    }, PHONE_WAIT)
)

console.log('Now sign out of the account that you set up, on the phone.')
check(
    'the owner signs out on the phone',
    await eventually(
        async () =>
            (await fromPhone(renamed)).some(
                (each) => each.method === 'DELETE' && each.path === '/v1/session'
            ),
        PHONE_WAIT
    )
)
await control(`rename?from=${renamed}&to=lumen-mail-2`, 'POST')
console.log(
    "The owner renamed the Worker again. Pull down the member's inbox: the phone app says that the mailbox was not found."
)
finish()
