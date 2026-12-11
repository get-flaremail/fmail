import * as z from 'zod/mini'
import {
    codeResultSchema,
    enrollResultSchema,
    meSchema,
    PASSWORD_ROUNDS,
    passwordParamsSchema,
    sessionResultSchema,
    userSchema,
} from '../shared/contract.ts'
import { newPassword, passwordKey } from '../shared/password.ts'
import { startWorker } from './local-worker.mts'
import { type Answer, addAddresses, bearer, check, client, finish } from './replay-kit.mts'

const SHOP = 'shop@example.test'
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' }
const DEVICE = { name: 'Replay', platform: 'web' } as const
const WRONG = 'not the password'

const worker = await startWorker()
const BASE = worker.base
const anonymous = client(BASE)

function parsed<T>(schema: z.ZodMiniType<T>, answer: Answer) {
    const result = schema.safeParse(answer.body)
    return result.success ? result.data : null
}

function errorOf(answer: Answer) {
    return String(Reflect.get(Object(Reflect.get(Object(answer.body), 'error')), 'code'))
}

async function keyFor(username: string, password: string) {
    const params = parsed(
        passwordParamsSchema,
        await anonymous.post('/v1/login/params', { username })
    )
    if (!params) throw new Error(`No salt for ${username}`)
    return passwordKey({ password, salt: params.salt, rounds: params.rounds })
}

async function signIn(
    username: string,
    password: string,
    options: { mode?: 'token' | 'cookie'; headers?: Record<string, string> } = {}
) {
    const key = await keyFor(username, password)
    return anonymous.post(
        '/v1/login',
        { username, key, ...DEVICE, mode: options.mode ?? 'token' },
        options.headers
    )
}

function tokenOf(answer: Answer) {
    const token = parsed(sessionResultSchema, answer)?.token
    if (!token) throw new Error(`No token: ${answer.status} ${JSON.stringify(answer.body)}`)
    return client(BASE, bearer(token))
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
    await addAddresses(owner, [SHOP])

    const addPerson = async (username: string, password?: string) =>
        owner.post('/v1/people', {
            name: username,
            username,
            role: 'member',
            addresses: [SHOP],
            ...(password ? { password: await newPassword(password) } : {}),
        })

    const added = await addPerson('Robin', 'robin first')
    const robin = parsed(userSchema, added)
    check(
        'an owner adds a member with a username, in lower case, and a password',
        added.status === 201 && robin?.username === 'robin' && robin.hasPassword === true,
        added.body
    )
    if (!robin) return

    const robinIn = await signIn('robin', 'robin first')
    const robinMe = parsed(meSchema, await tokenOf(robinIn).get('/v1/me'))
    check(
        'the member signs in with them',
        robinIn.status === 201 && robinMe?.id === robin.id && robinMe.hasPassword === true,
        robinIn.body
    )
    check('a username ignores case', (await signIn('ROBIN', 'robin first')).status === 201)

    const kimAdded = parsed(userSchema, await addPerson('kim'))
    check('a member without a password has none', kimAdded?.hasPassword === false, kimAdded)
    const refusals = [
        await signIn('robin', WRONG),
        await signIn('nobody', WRONG),
        await signIn('kim', WRONG),
    ]
    check(
        'a wrong password, an unknown username and a person without a password are refused alike',
        refusals.every((answer) => answer.status === 401 && errorOf(answer) === 'login_invalid'),
        refusals.map((answer) => [answer.status, answer.body])
    )
    const unknown = [
        parsed(
            passwordParamsSchema,
            await anonymous.post('/v1/login/params', { username: 'nobody' })
        ),
        parsed(
            passwordParamsSchema,
            await anonymous.post('/v1/login/params', { username: 'nobody' })
        ),
    ]
    check(
        "an unknown username has a salt like a person's, which stays the same",
        unknown[0] !== null &&
            unknown[0].salt === unknown[1]?.salt &&
            unknown[0].rounds === PASSWORD_ROUNDS,
        unknown
    )

    const invite = parsed(
        codeResultSchema,
        await owner.post('/v1/codes', { kind: 'invite', userId: kimAdded?.id })
    )
    const kimSession = await anonymous.post('/v1/session', {
        code: invite?.code,
        ...DEVICE,
        mode: 'token',
    })
    const kim = tokenOf(kimSession)
    const kimMe = parsed(meSchema, await kim.get('/v1/me'))
    const chosen = await kim.put('/v1/me/password', { password: await newPassword('kim chosen') })
    check(
        'an invitation signs in a person without a password, who chooses one',
        kimMe?.hasPassword === false &&
            chosen.status === 204 &&
            (await signIn('kim', 'kim chosen')).status === 201,
        { kimMe, chosen: chosen.body }
    )

    const robinClient = tokenOf(await signIn('robin', 'robin first'))
    const changes = [
        await robinClient.put('/v1/me/password', { password: await newPassword('robin second') }),
        await robinClient.put('/v1/me/password', {
            current: await keyFor('robin', WRONG),
            password: await newPassword('robin second'),
        }),
    ]
    check(
        'a change of password needs the current one',
        changes.every((answer) => answer.status === 403 && errorOf(answer) === 'password_invalid'),
        changes.map((answer) => [answer.status, answer.body])
    )
    const changed = await robinClient.put('/v1/me/password', {
        current: await keyFor('robin', 'robin first'),
        password: await newPassword('robin second'),
    })
    check(
        'with it, the new password works and the old one does not',
        changed.status === 204 &&
            (await signIn('robin', 'robin second')).status === 201 &&
            (await signIn('robin', 'robin first')).status === 401,
        changed.body
    )

    const cleared = await owner.put(`/v1/people/${robin.id}/password`, { password: null })
    const robinAfter = parsed(z.array(userSchema), await owner.get('/v1/people'))
    check(
        "an owner's reset clears the password and signs the person out",
        cleared.status === 204 &&
            (await robinClient.get('/v1/me')).status === 401 &&
            (await signIn('robin', 'robin second')).status === 401 &&
            robinAfter?.find((person) => person.id === robin.id)?.hasPassword === false,
        cleared.body
    )
    const set = await owner.put(`/v1/people/${robin.id}/password`, {
        password: await newPassword('robin from the owner'),
    })
    check(
        'an owner sets a new password',
        set.status === 204 && (await signIn('robin', 'robin from the owner')).status === 201,
        set.body
    )
    const robinAgain = tokenOf(await signIn('robin', 'robin from the owner'))
    check(
        "a member cannot set another person's password",
        (await robinAgain.put(`/v1/people/${kimAdded?.id}/password`, { password: null })).status ===
            403
    )

    const taken = [
        await addPerson('KIM', 'someone else'),
        await owner.patch(`/v1/people/${robin.id}`, { username: 'Kim' }),
    ]
    check(
        'usernames are unique, whatever their case',
        taken.every((answer) => answer.status === 409 && errorOf(answer) === 'username_taken'),
        taken.map((answer) => [answer.status, answer.body])
    )

    const people = await owner.get('/v1/people')
    const text = JSON.stringify(people.body)
    check(
        'the list of people holds no salt, key or hash',
        people.status === 200 && !/salt|key|hash/u.test(text),
        text
    )

    const links = [
        await robinAgain.post('/v1/codes', { kind: 'link' }),
        await owner.post('/v1/codes', { kind: 'link' }),
    ]
    check(
        'a member is refused a sign-in link, and an owner gets one',
        links[0]?.status === 403 && links[1]?.status === 201,
        links.map((answer) => answer.status)
    )

    const ownerMe = parsed(meSchema, await owner.get('/v1/me'))
    const named = await owner.patch('/v1/me', { username: 'Owner' })
    const memberRename = await robinAgain.patch('/v1/me', { username: 'robin2' })
    check(
        'an owner without a username chooses one, and a member cannot change theirs',
        ownerMe?.username === null &&
            named.status === 204 &&
            parsed(meSchema, await owner.get('/v1/me'))?.username === 'owner' &&
            memberRename.status === 403,
        { ownerMe, named: named.body, memberRename: memberRename.body }
    )
    const ownerPassword = await owner.put('/v1/me/password', {
        password: await newPassword('owner chosen'),
    })
    check(
        'and their first password, without a current one',
        ownerPassword.status === 204 && (await signIn('owner', 'owner chosen')).status === 201,
        ownerPassword.body
    )

    const cookieElsewhere = await signIn('kim', 'kim chosen', { mode: 'cookie' })
    const cookie = await signIn('kim', 'kim chosen', { mode: 'cookie', headers: SAME_ORIGIN })
    check(
        "a cookie session comes only from the mail app's own page",
        cookieElsewhere.status === 403 &&
            cookie.status === 201 &&
            (cookie.headers.get('set-cookie') ?? '').includes('__Host-fmail-session='),
        [cookieElsewhere.status, cookie.status]
    )

    await addPerson('lee', 'lee password')
    for (let tries = 0; tries < 10; tries++) await signIn('lee', WRONG)
    const waiting = await signIn('lee', 'lee password')
    check(
        'after 10 wrong passwords, the username waits, even with the right one',
        waiting.status === 429 &&
            errorOf(waiting) === 'login_wait' &&
            Number(waiting.headers.get('retry-after')) > 0,
        [waiting.status, waiting.body, waiting.headers.get('retry-after')]
    )
    check('and another username does not', (await signIn('kim', 'kim chosen')).status === 201)

    for (let tries = 0; tries < 30; tries++) await signIn(`guess${tries}`, WRONG)
    const fromThere = await signIn('kim', 'kim chosen')
    check(
        'one address that gives 30 wrong passwords waits, whatever the username',
        fromThere.status === 429 && errorOf(fromThere) === 'login_wait',
        [fromThere.status, fromThere.body]
    )
}

try {
    await main()
} finally {
    await worker.stop()
}
finish()
