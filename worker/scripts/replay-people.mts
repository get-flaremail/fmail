import { createServer } from 'node:http'
import * as z from 'zod/mini'
import {
    apiErrorSchema,
    codeResultSchema,
    deviceSchema,
    enrollResultSchema,
    meSchema,
    pairingClaimResultSchema,
    pairingInfoSchema,
    pairingStartSchema,
    sessionResultSchema,
    settingsSchema,
    statusSchema,
    threadDetailSchema,
    threadPageSchema,
    userSchema,
} from '../shared/contract.ts'
import { freePort, startReplayWorker } from './local-worker.mts'
import {
    type Answer,
    addAddresses,
    bearer,
    type Client,
    check,
    client,
    deleteWelcome,
    deliver,
    finish,
    waitFor,
} from './replay-kit.mts'

const ME = 'me@example.test'
const SHOP = 'shop@example.test'
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' }

const pushSchema = z.object({
    to: z.string(),
    title: z.optional(z.string()),
    subtitle: z.optional(z.string()),
    body: z.optional(z.string()),
    mutableContent: z.optional(z.boolean()),
    data: z.optional(
        z.object({
            devices: z.optional(z.array(z.string())),
            counts: z.optional(z.record(z.string(), z.number())),
        })
    ),
})
const pushes: z.infer<typeof pushSchema>[] = []
const pushStandIn = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => {
        body += chunk
    })
    request.on('end', () => {
        const messages = z.array(pushSchema).parse(JSON.parse(body || '[]'))
        pushes.push(...messages)
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(
            JSON.stringify({
                data: messages.map((message) =>
                    message.to.startsWith('h1.gone')
                        ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
                        : { status: 'ok' }
                ),
            })
        )
    })
})
const pushPort = await freePort()
pushStandIn.listen(pushPort)
const worker = await startReplayWorker('replay-people', {
    vars: { PUSH_URL: `http://localhost:${pushPort}` },
})
const BASE = worker.base
const anonymous = client(BASE)
const PARAMETER = /:[^/]+/gu

function parsed<T>(schema: z.ZodMiniType<T>, answer: Answer) {
    const result = schema.safeParse(answer.body)
    return result.success ? result.data : null
}

async function threadsOf(as: Client, query = 'view=inbox') {
    return parsed(threadPageSchema, await as.get(`/v1/threads?${query}`))?.threads ?? []
}

async function threadBySubject(as: Client, subject: string, query?: string) {
    return (await threadsOf(as, query)).find((thread) => thread.subject === subject)
}

async function ownerRoutes() {
    const answer = await fetch(`${BASE}/replay/owners`)
    return z
        .object({ routes: z.array(z.object({ method: z.string(), path: z.string() })) })
        .parse(await answer.json()).routes
}

function sendAs(as: Client, method: string, path: string) {
    switch (method) {
        case 'GET':
            return as.get(path)
        case 'DELETE':
            return as.delete(path)
        case 'POST':
            return as.post(path, {})
        case 'PUT':
            return as.put(path, {})
        case 'PATCH':
            return as.patch(path, {})
        default:
            throw new Error(`The replay cannot send ${method}`)
    }
}

function cookieOf(answer: Answer) {
    return answer.headers.get('set-cookie') ?? ''
}

async function notified() {
    await waitFor(async () => pushes.length > 0, 15)
    return pushes
}

function sessionValue(setCookie: string) {
    return setCookie.match(/__Host-fmail-session=([^;]*)/u)?.[1] ?? ''
}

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
    await addAddresses(owner, [ME, SHOP])
    await deleteWelcome(owner)

    const ownerMe = parsed(meSchema, await owner.get('/v1/me'))
    check('the device from setup belongs to the owner', ownerMe?.role === 'owner', ownerMe)

    for (const mail of [
        {
            from: 'Alice <alice@sender.test>',
            to: ME,
            subject: 'For me',
            messageId: '<a1@sender.test>',
        },
        {
            from: 'Bob <bob@sender.test>',
            to: SHOP,
            subject: 'For the shop',
            messageId: '<b1@sender.test>',
        },
        { from: 'News <news@sender.test>', to: 'me+news@example.test', subject: 'Plus mail' },
    ]) {
        await deliver(BASE, mail)
    }
    const delivered = await waitFor(async () => (await threadsOf(owner)).length === 3)
    check('three mails arrive', delivered)

    const plus = await threadBySubject(owner, 'Plus mail')
    check('a plus address counts as its base address', plus?.ownAddress === ME, plus)
    const meAgain = parsed(meSchema, await owner.get('/v1/me'))
    check(
        'the owner has every address',
        JSON.stringify(meAgain?.addresses) === JSON.stringify([ME, SHOP]),
        meAgain?.addresses
    )

    const created = parsed(
        userSchema,
        await owner.post('/v1/people', {
            name: 'Sam',
            username: 'sam',
            role: 'member',
            addresses: ['Shop@Example.test'],
        })
    )
    check('an owner adds a member with an address', created?.addresses[0] === SHOP, created)
    if (!created) throw new Error('The member was not created')
    const invite = parsed(
        codeResultSchema,
        await owner.post('/v1/codes', { kind: 'invite', userId: created.id })
    )
    check(
        'an invitation lasts seven days',
        invite !== null && Math.abs(invite.expiresAt - Date.now() - 7 * 86_400_000) < 60_000,
        invite
    )
    const exchange = {
        code: invite?.code ?? '',
        name: 'Sam laptop',
        platform: 'web',
        mode: 'token',
    }
    const joined = parsed(sessionResultSchema, await anonymous.post('/v1/session', exchange))
    check('an invitation becomes a token', Boolean(joined?.token), joined)
    const again = await anonymous.post('/v1/session', exchange)
    check('a code works once', again.status === 401, again.body)
    const member = client(BASE, bearer(joined?.token ?? ''))

    const memberMe = parsed(meSchema, await member.get('/v1/me'))
    check(
        'the member has only the shop address',
        memberMe?.role === 'member' &&
            JSON.stringify(memberMe.addresses) === JSON.stringify([SHOP]),
        memberMe
    )
    const memberInbox = await threadsOf(member)
    check(
        "the member's inbox holds only the shop's mail",
        memberInbox.length === 1 && memberInbox[0]?.subject === 'For the shop',
        memberInbox.map((thread) => thread.subject)
    )
    check(
        'the address filter does not widen it',
        (await threadsOf(member, `view=inbox&address=${encodeURIComponent(ME)}`)).length === 0
    )
    const found = parsed(threadPageSchema, await member.get('/v1/search?q=for'))
    check(
        'search finds only the shop mail',
        found?.threads.length === 1 && found.threads[0]?.subject === 'For the shop',
        found?.threads.map((thread) => thread.subject)
    )

    const mine = await threadBySubject(owner, 'For me')
    const mineDetail = parsed(threadDetailSchema, await owner.get(`/v1/threads/${mine?.id}`))
    const mineMessage = mineDetail?.messages[0]?.id ?? ''
    check(
        "another address's conversation is not found",
        (await member.get(`/v1/threads/${mine?.id}`)).status === 404
    )
    check(
        "another address's message body is not found",
        (await member.get(`/v1/messages/${mineMessage}/body`)).status === 404
    )
    check(
        "another address's original is not found",
        (await member.get(`/v1/messages/${mineMessage}/raw`)).status === 404
    )
    const missing = await member.get('/v1/threads/999999')
    check(
        'and the same as a conversation that does not exist',
        missing.status === 404 &&
            JSON.stringify(missing.body) ===
                JSON.stringify((await member.get(`/v1/threads/${mine?.id}`)).body)
    )
    await member.post('/v1/threads/actions', { ids: [mine?.id], action: 'trash' })
    check(
        "an action on another address's conversation does nothing",
        (await threadBySubject(owner, 'For me'))?.mailbox === 'inbox'
    )
    const reply = await member.post('/v1/send', {
        idempotencyKey: crypto.randomUUID(),
        from: { name: 'Sam', address: SHOP },
        to: [{ name: '', address: 'alice@sender.test' }],
        cc: [],
        bcc: [],
        subject: 'Re: For me',
        text: 'Hi',
        uploads: [],
        context: { kind: 'reply', messageId: mineMessage },
    })
    check("a reply to another address's message is not found", reply.status === 404, reply.body)
    const spoofed = await member.post('/v1/send', {
        idempotencyKey: crypto.randomUUID(),
        from: { name: 'Sam', address: ME },
        to: [{ name: '', address: 'carol@sender.test' }],
        cc: [],
        bcc: [],
        subject: 'Hello',
        text: 'Hi',
        uploads: [],
        context: { kind: 'new' },
    })
    check('a member cannot send from another address', spoofed.status === 403, spoofed.body)
    const sent = await member.post('/v1/send', {
        idempotencyKey: crypto.randomUUID(),
        from: { name: 'Sam', address: SHOP },
        to: [{ name: 'Carol', address: 'carol@sender.test' }],
        cc: [],
        bcc: [],
        subject: 'From the shop',
        text: 'Hi',
        uploads: [],
        context: { kind: 'new' },
    })
    check('a member sends from their address', sent.status === 201, sent.body)

    const memberStatus = parsed(statusSchema, await member.get('/v1/status'))
    check(
        "the member's status counts only their address",
        JSON.stringify(Object.keys(memberStatus?.unreadByAddress ?? {})) ===
            JSON.stringify([SHOP]) && memberStatus?.inboxUnread === 1,
        memberStatus
    )
    const contacts = (await member.get('/v1/contacts')).body
    check(
        "the member's contacts leave out the other address's people",
        Array.isArray(contacts) &&
            JSON.stringify(contacts).includes('carol@sender.test') &&
            !JSON.stringify(contacts).includes('alice@sender.test'),
        contacts
    )
    const memberDevices = parsed(z.array(deviceSchema), await member.get('/v1/devices'))
    check(
        'a member sees only their own devices',
        memberDevices?.length === 1 && memberDevices[0]?.current === true,
        memberDevices
    )
    check(
        "a member cannot remove the owner's device",
        (await member.delete(`/v1/devices/${enrolled.deviceId}`)).status === 404
    )
    for (const [what, answer] of [
        ['the list of people', await member.get('/v1/people')],
        [
            'adding a person',
            await member.post('/v1/people', { name: 'X', role: 'owner', addresses: [] }),
        ],
        ['an invitation', await member.post('/v1/codes', { kind: 'invite', userId: created.id })],
        ['the storage overview', await member.get('/v1/storage')],
        ['erasing the files', await member.post('/v1/storage/erase')],
    ] as const) {
        check(`a member is refused ${what}`, answer.status === 403, answer.status)
    }
    const owners = await ownerRoutes()
    const letIn: string[] = []
    for (const route of owners) {
        const answer = await sendAs(member, route.method, route.path.replaceAll(PARAMETER, 'x'))
        if (
            !(answer.status === 403 && parsed(apiErrorSchema, answer)?.error.code === 'forbidden')
        ) {
            letIn.push(`${route.method} ${route.path}: ${answer.status}`)
        }
    }
    check(
        'a member is refused on every route for owners',
        owners.some((route) => route.method === 'GET' && route.path === '/v1/people') &&
            letIn.length === 0,
        { routes: owners.length, letIn }
    )

    await owner.put('/v1/settings', {
        signatures: { [ME]: 'Owner', [SHOP]: 'Shop' },
        names: { [ME]: 'Me', [SHOP]: 'The Shop' },
        forwardCopies: { [ME]: 'backup@sender.test' },
        replacedRules: {},
        addresses: [ME, SHOP],
    })
    const memberSettings = parsed(settingsSchema, await member.get('/v1/settings'))
    check(
        'a member sees the settings of their address only',
        JSON.stringify(memberSettings?.names) === JSON.stringify({ [SHOP]: 'The Shop' }) &&
            Object.keys(memberSettings?.forwardCopies ?? {}).length === 0,
        memberSettings
    )
    await member.put('/v1/settings', {
        signatures: { [ME]: 'Taken over', [SHOP]: 'Sam at the shop' },
        names: { [ME]: 'Taken over', [SHOP]: "Sam's shop" },
        forwardCopies: {},
        replacedRules: {},
        addresses: [],
    })
    const ownerSettings = parsed(settingsSchema, await owner.get('/v1/settings'))
    check(
        'a member changes only the name and signature of their address',
        ownerSettings?.signatures[ME] === 'Owner' &&
            ownerSettings.names[ME] === 'Me' &&
            ownerSettings.signatures[SHOP] === 'Sam at the shop' &&
            ownerSettings.names[SHOP] === "Sam's shop" &&
            ownerSettings.forwardCopies[ME] === 'backup@sender.test' &&
            ownerSettings.addresses.length === 2,
        ownerSettings
    )

    const crossSend = await owner.post('/v1/send', {
        idempotencyKey: crypto.randomUUID(),
        from: { name: 'Me', address: ME },
        to: [{ name: 'Shop', address: SHOP }],
        cc: [],
        bcc: [],
        subject: 'Between us',
        text: 'Inside mail',
        uploads: [],
        context: { kind: 'new' },
    })
    const crossThread = (crossSend.body as { threadId?: string } | null)?.threadId
    const crossDetail = parsed(threadDetailSchema, await owner.get(`/v1/threads/${crossThread}`))
    const rfcId = crossDetail?.messages[0]?.rfcMessageId ?? ''
    await deliver(BASE, { from: `Me <${ME}>`, to: SHOP, subject: 'Between us', messageId: rfcId })
    await waitFor(async () => Boolean(await threadBySubject(member, 'Between us')))
    const shopCopy = await threadBySubject(owner, 'Between us')
    const sentCopy = (await threadsOf(owner, 'view=sent')).find(
        (thread) => thread.subject === 'Between us'
    )
    check(
        'mail between two own addresses makes two conversations',
        shopCopy?.ownAddress === SHOP && sentCopy?.ownAddress === ME && shopCopy.id !== sentCopy.id,
        { shopCopy, sentCopy }
    )
    check(
        'the member sees the copy of their address',
        (await threadBySubject(member, 'Between us'))?.id === shopCopy?.id
    )
    await deliver(BASE, { from: `Me <${ME}>`, to: SHOP, subject: 'Between us', messageId: rfcId })
    check(
        'a second delivery of the copy is stored once',
        (await threadsOf(owner)).filter((thread) => thread.subject === 'Between us').length === 1
    )

    await owner.patch('/v1/devices/current', { pushToken: 'h1.owner' })
    await member.patch('/v1/devices/current', { pushToken: 'h1.member' })
    pushes.length = 0
    await deliver(BASE, { from: 'Dan <dan@sender.test>', to: ME, subject: 'Owner only' })
    await notified()
    check(
        "a member's phone gets no notification for another address",
        pushes.length === 1 && pushes[0]?.to === 'h1.owner',
        pushes
    )
    pushes.length = 0
    await deliver(BASE, { from: 'Dan <dan@sender.test>', to: SHOP, subject: 'For both' })
    await notified()
    check(
        'both phones get a notification for the shared address',
        pushes
            .map((push) => push.to)
            .sort()
            .join() === 'h1.member,h1.owner',
        pushes
    )

    const bothDevices = [ownerMe?.deviceId, memberMe?.deviceId].sort().join()
    await owner.patch('/v1/devices/current', { pushToken: 'h1.phone' })
    await member.patch('/v1/devices/current', { pushToken: 'h1.phone' })
    pushes.length = 0
    await deliver(BASE, {
        from: 'Dan <dan@sender.test>',
        to: SHOP,
        subject: 'One phone',
        text: 'Lunch is at noon.',
    })
    const [single] = await notified()
    check(
        'a phone that holds both people gets one notification, which names both devices with their counts',
        pushes.length === 1 &&
            single?.to === 'h1.phone' &&
            [...(single.data?.devices ?? [])].sort().join() === bothDevices &&
            Object.keys(single.data?.counts ?? {})
                .sort()
                .join() === bothDevices,
        pushes
    )
    check(
        'it shows the sender, the subject and the start of the message, and not the address that the mail came to',
        single?.title === 'Dan' &&
            single.subtitle === 'One phone' &&
            single.body === 'Lunch is at noon.' &&
            !JSON.stringify(single).includes(SHOP),
        single
    )
    check(
        "it lets the phone's notification service extension add up the counts",
        single?.mutableContent === true,
        single
    )
    await member.patch('/v1/devices/current', { pushExcerpt: false })
    pushes.length = 0
    await deliver(BASE, { from: 'Dan <dan@sender.test>', to: SHOP, subject: 'No excerpt' })
    await notified()
    check(
        'when one of its people has no excerpts, it shows the sender and the subject only',
        pushes.length === 1 &&
            pushes[0]?.title === 'Dan' &&
            pushes[0]?.body === 'No excerpt' &&
            pushes[0]?.subtitle === undefined,
        pushes
    )
    const memberDevice = parsed(z.array(deviceSchema), await member.get('/v1/devices'))?.find(
        (device) => device.current
    )
    check(
        'a device reports that it hides excerpts',
        memberDevice?.pushExcerpt === false,
        memberDevice
    )
    await member.patch('/v1/devices/current', { pushPreview: false })
    pushes.length = 0
    await deliver(BASE, { from: 'Dan <dan@sender.test>', to: SHOP, subject: 'Private' })
    await notified()
    check(
        'when one of its people has no previews, it shows neither the sender nor the subject',
        pushes.length === 1 &&
            pushes[0]?.title === 'New mail' &&
            pushes[0]?.body === undefined &&
            pushes[0]?.subtitle === undefined,
        pushes
    )
    await owner.patch('/v1/devices/current', { pushToken: 'h1.gone' })
    await member.patch('/v1/devices/current', { pushToken: 'h1.gone' })
    await deliver(BASE, { from: 'Dan <dan@sender.test>', to: SHOP, subject: 'Refused' })
    const dropped = await waitFor(async () => {
        const devices = parsed(z.array(deviceSchema), await owner.get('/v1/devices')) ?? []
        return devices.length > 0 && devices.every((device) => !device.push)
    }, 15)
    check('a handle that the service refuses is dropped from every device that has it', dropped)

    const androidLink = parsed(codeResultSchema, await owner.post('/v1/codes', { kind: 'link' }))
    const android = parsed(
        sessionResultSchema,
        await anonymous.post('/v1/session', {
            code: androidLink?.code ?? '',
            name: 'Owner Android',
            platform: 'android',
            mode: 'token',
        })
    )
    const ownerAndroid = client(BASE, bearer(android?.token ?? ''))
    await ownerAndroid.patch('/v1/devices/current', { pushToken: 'h1.android' })
    pushes.length = 0
    await deliver(BASE, {
        from: 'Dan <dan@sender.test>',
        to: ME,
        subject: 'On Android',
        text: 'See you there.',
    })
    await notified()
    check(
        'an Android phone gets the subject and the start of the message as its text',
        pushes.length === 1 &&
            pushes[0]?.to === 'h1.android' &&
            pushes[0]?.title === 'Dan' &&
            pushes[0]?.body === 'On Android\nSee you there.' &&
            pushes[0]?.subtitle === undefined,
        pushes
    )
    await ownerAndroid.patch('/v1/devices/current', { pushToken: null })

    const link = parsed(codeResultSchema, await owner.post('/v1/codes', { kind: 'link' }))
    check(
        "a link for one's own device lasts ten minutes",
        link !== null && Math.abs(link.expiresAt - Date.now() - 600_000) < 60_000,
        link
    )
    const cookieRequest = {
        code: link?.code ?? '',
        name: 'Helium on macOS',
        platform: 'web',
        mode: 'cookie',
    }
    const elsewhere = await anonymous.post('/v1/session', cookieRequest, {
        'sec-fetch-site': 'cross-site',
    })
    check(
        'a cookie is refused to a page of another site',
        elsewhere.status === 403,
        elsewhere.status
    )
    const browser = await anonymous.post('/v1/session', cookieRequest, SAME_ORIGIN)
    const setCookie = cookieOf(browser)
    check(
        "a code becomes a cookie for the app's own page",
        browser.status === 201 &&
            setCookie.startsWith('__Host-fmail-session=') &&
            /HttpOnly/u.test(setCookie) &&
            /Secure/u.test(setCookie) &&
            /SameSite=Strict/u.test(setCookie) &&
            /Path=\//u.test(setCookie),
        setCookie
    )
    check(
        'the answer holds no token that a script could read',
        parsed(sessionResultSchema, browser)?.token === undefined,
        browser.body
    )
    const cookie = { cookie: `__Host-fmail-session=${sessionValue(setCookie)}` }
    const withCookie = client(BASE, cookie)
    check(
        "the cookie works on the app's own page",
        (await withCookie.get('/v1/me', SAME_ORIGIN)).status === 200
    )
    for (const site of ['cross-site', 'same-site', 'none']) {
        const answer = await withCookie.get('/v1/me', { 'sec-fetch-site': site })
        check(`the cookie is refused from ${site}`, answer.status === 403, answer.status)
    }
    check(
        'the cookie is refused without Sec-Fetch-Site',
        (await withCookie.get('/v1/me')).status === 403
    )
    const crossOrigin = await owner.get('/v1/me', {
        origin: 'https://app.example.test',
        'sec-fetch-site': 'cross-site',
    })
    check(
        'a token from another origin is answered',
        crossOrigin.status === 200 && crossOrigin.headers.get('access-control-allow-origin') === '*'
    )
    const signOut = await withCookie.delete('/v1/session', SAME_ORIGIN)
    check(
        'signing out clears the cookie',
        signOut.status === 204 && /Max-Age=0/u.test(cookieOf(signOut)),
        cookieOf(signOut)
    )
    const after = await withCookie.get('/v1/me', SAME_ORIGIN)
    check(
        'the old cookie is refused, and the browser is told to forget it',
        after.status === 401 && /Max-Age=0/u.test(cookieOf(after)),
        after.status
    )
    const ownLink = parsed(codeResultSchema, await owner.post('/v1/codes', { kind: 'link' }))
    const first = await anonymous.post(
        '/v1/session',
        { ...cookieRequest, code: ownLink?.code ?? '' },
        SAME_ORIGIN
    )
    const firstBrowser = client(BASE, {
        cookie: `__Host-fmail-session=${sessionValue(cookieOf(first))}`,
    })
    const invitation = parsed(
        codeResultSchema,
        await owner.post('/v1/codes', { kind: 'invite', userId: created.id })
    )
    const second = await firstBrowser.post(
        '/v1/session',
        { ...cookieRequest, code: invitation?.code ?? '' },
        SAME_ORIGIN
    )
    const secondBrowser = client(BASE, {
        cookie: `__Host-fmail-session=${sessionValue(cookieOf(second))}`,
    })
    const firstDevice = parsed(sessionResultSchema, first)?.deviceId
    const ownerDevices = parsed(z.array(deviceSchema), await owner.get('/v1/devices')) ?? []
    check(
        "signing in again on a browser ends the session that the browser's cookie held",
        second.status === 201 &&
            (await firstBrowser.get('/v1/me', SAME_ORIGIN)).status === 401 &&
            parsed(meSchema, await secondBrowser.get('/v1/me', SAME_ORIGIN))?.id === created.id &&
            firstDevice !== undefined &&
            !ownerDevices.some((device) => device.id === firstDevice),
        { second: second.status, firstDevice }
    )

    const started = parsed(
        pairingStartSchema,
        await anonymous.post('/v1/pairings', { name: 'Firefox on Linux', platform: 'web' })
    )
    check(
        'a new browser gets a short code',
        /^[2-9A-Z]{4}-[2-9A-Z]{4}$/u.test(started?.code ?? ''),
        started
    )
    const claim = { secret: started?.secret ?? '', mode: 'token' }
    const waiting = parsed(
        pairingClaimResultSchema,
        await anonymous.post('/v1/pairings/claim', claim)
    )
    check('until it is approved, the browser waits', waiting?.kind === 'waiting', waiting)
    const typed = (started?.code ?? '').toLowerCase().replace('-', '')
    const info = parsed(pairingInfoSchema, await member.get(`/v1/pairings/${typed}`))
    check(
        'the approving device sees which browser asks, from a code typed loosely',
        info?.name === 'Firefox on Linux' && info.platform === 'web',
        info
    )
    check(
        'the member approves it',
        (await member.post(`/v1/pairings/${started?.code}/approve`)).status === 204
    )
    check(
        'a code is approved once',
        (await owner.post(`/v1/pairings/${started?.code}/approve`)).status === 404
    )
    const approved = parsed(
        pairingClaimResultSchema,
        await anonymous.post('/v1/pairings/claim', claim)
    )
    const pairedToken = approved?.kind === 'approved' ? (approved.session.token ?? '') : ''
    const paired = parsed(meSchema, await client(BASE, bearer(pairedToken)).get('/v1/me'))
    check(
        'the new browser is signed in as the person who approved',
        paired?.id === memberMe?.id && paired?.deviceId !== memberMe?.deviceId,
        paired
    )
    check(
        'and collects its session once',
        (await anonymous.post('/v1/pairings/claim', claim)).status === 404
    )

    const before = parsed(statusSchema, await owner.get('/v1/status'))
    const unreadBefore = (await threadBySubject(owner, 'For me'))?.unreadCount
    for (const path of [
        '/v1/me',
        '/v1/threads?view=inbox',
        `/v1/threads/${mine?.id}`,
        `/v1/messages/${mineMessage}/body`,
        '/v1/search?q=mail',
        '/v1/contacts',
        '/v1/devices',
        '/v1/settings',
        '/v1/people',
        '/v1/storage',
        `/v1/pairings/${started?.code}`,
    ]) {
        await owner.get(path)
    }
    const afterGets = parsed(statusSchema, await owner.get('/v1/status'))
    check(
        'no GET request changes anything',
        before !== null &&
            afterGets?.changes === before.changes &&
            (await threadBySubject(owner, 'For me'))?.unreadCount === unreadBefore,
        { before: before?.changes, after: afterGets?.changes }
    )
    await owner.post('/v1/threads/actions', { ids: [mine?.id], action: 'read' })
    const changed = parsed(statusSchema, await owner.get('/v1/status'))
    check(
        'an action changes the change number',
        (changed?.changes ?? 0) > (afterGets?.changes ?? 0),
        changed?.changes
    )

    check(
        'the last owner cannot be removed',
        (await owner.delete(`/v1/people/${ownerMe?.id}`)).status === 409
    )
    check(
        'the last owner cannot become a member',
        (await owner.patch(`/v1/people/${ownerMe?.id}`, { role: 'member' })).status === 409
    )
    check(
        'an owner removes the member',
        (await owner.delete(`/v1/people/${created.id}`)).status === 204
    )
    check("the member's devices are signed out", (await member.get('/v1/me')).status === 401)
    check(
        'and so is the browser that the member approved',
        (await client(BASE, bearer(pairedToken)).get('/v1/me')).status === 401
    )

    check('a request without a session is refused', (await anonymous.get('/v1/me')).status === 401)
    const page = await fetch(`${BASE}/`, { headers: { accept: 'text/html' } })
    check(
        'a mailbox without the web app says so on its page',
        page.status === 404 &&
            (await page.text()).includes('no web app yet') &&
            page.headers.get('content-security-policy')?.includes("default-src 'none'") === true
    )
}

try {
    await main()
} finally {
    pushStandIn.close()
    worker.stop()
}
finish()
