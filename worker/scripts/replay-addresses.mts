import * as z from 'zod/mini'
import {
    type ApiErrorCode,
    addressListSchema,
    apiErrorSchema,
    bodySchema,
    codeResultSchema,
    contactSchema,
    enrollResultSchema,
    mailboxSettingsSchema,
    meSchema,
    sessionResultSchema,
    settingsSchema,
    statusSchema,
    threadDetailSchema,
    threadPageSchema,
    userSchema,
} from '../shared/contract.ts'
import { startWorker } from './local-worker.mts'
import {
    type Answer,
    addAddresses,
    bearer,
    type Client,
    check,
    client,
    deliver,
    finish,
    waitFor,
} from './replay-kit.mts'

const ME = 'me@example.test'
const SHOP = 'shop@example.test'
const STRANGER = 'random@example.test'
const LINE = 'Sent with FlareMail.app'
const WELCOME = 'Welcome to FlareMail'

const worker = await startWorker()
const BASE = worker.base
const anonymous = client(BASE)

function parsed<T>(schema: z.ZodMiniType<T>, answer: Answer) {
    const result = schema.safeParse(answer.body)
    return result.success ? result.data : null
}

function refused(answer: Answer, status: number, code: ApiErrorCode) {
    return answer.status === status && parsed(apiErrorSchema, answer)?.error.code === code
}

async function subjectsOf(as: Client, view: string) {
    const page = parsed(threadPageSchema, await as.get(`/v1/threads?view=${view}`))
    return (page?.threads ?? []).map((thread) => thread.subject).toSorted()
}

async function statusOf(as: Client) {
    const status = parsed(statusSchema, await as.get('/v1/status'))
    if (!status) throw new Error('No status')
    return status
}

async function addressesOf(as: Client) {
    return parsed(meSchema, await as.get('/v1/me'))?.addresses ?? null
}

async function settingsOf(as: Client) {
    const settings = parsed(settingsSchema, await as.get('/v1/settings'))
    if (!settings) throw new Error('No settings')
    return settings
}

async function welcomeText(as: Client) {
    const page = parsed(threadPageSchema, await as.get('/v1/threads?view=inbox'))
    const thread = page?.threads.find((each) => each.subject === WELCOME)
    const detail = parsed(threadDetailSchema, await as.get(`/v1/threads/${thread?.id}`))
    const read = async () =>
        parsed(bodySchema, await as.get(`/v1/messages/${detail?.messages[0]?.id}/body`))
    await waitFor(async () => (await read())?.kind === 'text')
    const body = await read()
    return body?.kind === 'text' ? body.text : null
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

async function main() {
    const enrolled = parsed(
        enrollResultSchema,
        await anonymous.post(
            '/v1/devices',
            { name: 'Owner phone', platform: 'ios' },
            bearer(worker.enrollSecret)
        )
    )
    if (!enrolled) throw new Error('The owner could not enroll')
    const owner = client(BASE, bearer(enrolled.token))

    check('a new mailbox has no addresses', same(await addressesOf(owner), []))
    const mailbox = parsed(
        mailboxSettingsSchema,
        await owner.patch('/v1/mailbox', { domains: [' Example.test'] })
    )
    check(
        'setup tells the mailbox its domain, and other mail is kept at first',
        same(mailbox, { domains: ['example.test'], otherMail: 'keep' }),
        mailbox
    )

    const added = await owner.post('/v1/addresses', { address: 'Me@Example.test' })
    check(
        'an owner adds an address',
        added.status === 201 && same(parsed(addressListSchema, added)?.addresses, [ME]),
        added.body
    )
    check(
        'with the line about FlareMail as its signature',
        (await settingsOf(owner)).signatures[ME] === LINE
    )
    check(
        'the first address brings a welcome message to its inbox',
        same(await subjectsOf(owner, 'inbox'), [WELCOME])
    )
    const welcome = await welcomeText(owner)
    check(
        'which says that the address now comes to the inbox',
        welcome?.startsWith(`Mail for ${ME} now comes to this inbox.`) === true,
        welcome
    )
    const contacts = parsed(z.array(contactSchema), await owner.get('/v1/contacts'))
    check('and whose sender is not suggested when writing', contacts?.length === 0, contacts)
    check(
        'an address at a domain that does not route here is refused',
        refused(
            await owner.post('/v1/addresses', { address: 'me@elsewhere.test' }),
            400,
            'domain_unknown'
        )
    )
    await addAddresses(owner, [SHOP])
    check(
        'every new address starts with the line',
        (await settingsOf(owner)).signatures[SHOP] === LINE
    )
    check(
        'a later address brings no other welcome',
        same(await subjectsOf(owner, 'inbox'), [WELCOME])
    )

    await deliver(BASE, { from: 'Alice <alice@sender.test>', to: ME, subject: 'For me' })
    await deliver(BASE, { from: 'Spam <spam@sender.test>', to: STRANGER, subject: 'For nobody' })
    await waitFor(
        async () =>
            (await subjectsOf(owner, 'inbox')).length === 2 &&
            (await subjectsOf(owner, 'other')).length === 1
    )
    check(
        "mail for one of the mailbox's addresses goes to the inbox",
        same(await subjectsOf(owner, 'inbox'), ['For me', WELCOME])
    )
    check(
        'mail for another address goes to other',
        same(await subjectsOf(owner, 'other'), ['For nobody'])
    )
    const status = await statusOf(owner)
    check(
        'and is counted there, not in the inbox',
        status.inboxUnread === 2 &&
            status.otherUnread === 1 &&
            status.unreadByAddress[STRANGER] === undefined,
        status
    )
    check('the other address does not join the list', same(await addressesOf(owner), [ME, SHOP]))

    check(
        'a person gets only addresses that the mailbox has',
        refused(
            await owner.post('/v1/people', {
                name: 'Eve',
                username: 'eve',
                role: 'member',
                addresses: [STRANGER],
            }),
            400,
            'address_unknown'
        )
    )
    const created = parsed(
        userSchema,
        await owner.post('/v1/people', {
            name: 'Sam',
            username: 'sam',
            role: 'member',
            addresses: [SHOP],
        })
    )
    if (!created) throw new Error('The member was not created')
    const invite = await owner.post('/v1/codes', { kind: 'invite', userId: created.id })
    const joined = parsed(
        sessionResultSchema,
        await anonymous.post('/v1/session', {
            code: parsed(codeResultSchema, invite)?.code ?? '',
            name: 'Sam laptop',
            platform: 'web',
            mode: 'token',
        })
    )
    if (!joined?.token) throw new Error('The member could not join')
    const member = client(BASE, bearer(joined.token))
    check(
        'a member sees nothing of other',
        (await subjectsOf(member, 'other')).length === 0 &&
            (await statusOf(member)).otherUnread === 0
    )
    check(
        'only an owner adds an address',
        refused(await member.post('/v1/addresses', { address: 'x@example.test' }), 403, 'forbidden')
    )
    check(
        'or changes what happens to other mail',
        refused(await member.patch('/v1/mailbox', { otherMail: 'refuse' }), 403, 'forbidden')
    )
    const saved = await member.put(`/v1/addresses/${SHOP}`, { name: 'Shop', signature: 'The shop' })
    const shopSettings = await settingsOf(owner)
    check(
        'a member saves the name and signature of their address',
        saved.status === 200 &&
            shopSettings.names[SHOP] === 'Shop' &&
            shopSettings.signatures[SHOP] === 'The shop',
        saved.body
    )
    check(
        "but not those of another's",
        (await member.put(`/v1/addresses/${ME}`, { name: 'Me', signature: '' })).status === 404
    )
    await owner.put(`/v1/addresses/${ME}`, { name: '', signature: '' })
    check('an empty signature removes it', (await settingsOf(owner)).signatures[ME] === undefined)
    await addAddresses(owner, [ME])
    check(
        'adding an address that the mailbox has leaves its signature',
        (await settingsOf(owner)).signatures[ME] === undefined
    )

    await addAddresses(owner, [STRANGER])
    check(
        'adding an address brings its mail from other to the inbox',
        same(await subjectsOf(owner, 'inbox'), ['For me', 'For nobody', WELCOME]) &&
            (await subjectsOf(owner, 'other')).length === 0
    )

    const removed = await owner.delete(`/v1/addresses/${SHOP}`)
    check(
        'an owner removes an address',
        removed.status === 200 &&
            same(parsed(addressListSchema, removed)?.addresses, [ME, STRANGER]),
        removed.body
    )
    check('its member loses it', same(await addressesOf(member), []))
    const after = await settingsOf(owner)
    check(
        'and its name and signature go',
        after.names[SHOP] === undefined && after.signatures[SHOP] === undefined
    )
    await deliver(BASE, { from: 'Bob <bob@sender.test>', to: SHOP, subject: 'For the old shop' })
    await waitFor(async () => (await subjectsOf(owner, 'other')).length === 1)
    check(
        'later mail for it waits in other',
        same(await subjectsOf(owner, 'other'), ['For the old shop'])
    )
    check(
        'removing an address that the mailbox does not have answers 404',
        (await owner.delete('/v1/addresses/nobody@example.test')).status === 404
    )

    await owner.patch('/v1/mailbox', { otherMail: 'refuse' })
    const bounced = await deliver(BASE, {
        from: 'Spam <spam@sender.test>',
        to: 'someone@example.test',
        subject: 'Refused',
    })
    check('an owner can refuse mail for other addresses', bounced >= 400, bounced)
    const kept = await deliver(BASE, {
        from: 'Alice <alice@sender.test>',
        to: ME,
        subject: 'Still mine',
    })
    await waitFor(async () => (await subjectsOf(owner, 'inbox')).includes('Still mine'))
    check(
        "while mail for the mailbox's addresses still arrives",
        kept === 200 && (await subjectsOf(owner, 'inbox')).includes('Still mine'),
        kept
    )
    const settings = await settingsOf(owner)
    await owner.put('/v1/settings', {
        ...settings,
        forwardCopies: { '*@example.test': 'catch-all@elsewhere.test' },
    })
    const forwarded = await deliver(BASE, {
        from: 'Carol <carol@sender.test>',
        to: 'sales@example.test',
        subject: 'Forwarded',
    })
    check(
        "a refused address's mail goes where the old catch-all sent it",
        forwarded === 200 && !(await subjectsOf(owner, 'other')).includes('Forwarded'),
        forwarded
    )

    const old = await settingsOf(owner)
    const oldList = { ...old, addresses: [...old.addresses, 'Legacy@example.test'] }
    await owner.put('/v1/settings', oldList)
    check(
        "an old app's address joins the list",
        (await addressesOf(owner))?.includes('legacy@example.test') === true
    )
    await owner.delete('/v1/addresses/legacy@example.test')
    await owner.put('/v1/settings', oldList)
    check(
        'one that an owner removed stays removed when the old app sends its list again',
        (await addressesOf(owner))?.includes('legacy@example.test') === false,
        await addressesOf(owner)
    )

    for (const address of (await addressesOf(owner)) ?? []) {
        await owner.delete(`/v1/addresses/${address}`)
    }
    await addAddresses(owner, [ME])
    const welcomes = [
        ...(await subjectsOf(owner, 'inbox')),
        ...(await subjectsOf(owner, 'other')),
    ].filter((subject) => subject === WELCOME)
    check('a mailbox that had addresses gets no second welcome', welcomes.length === 1, welcomes)
}

try {
    await main()
} finally {
    worker.stop()
}
finish()
