import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import {
    codeResultSchema,
    enrollResultSchema,
    sessionResultSchema,
    upgradeSchema,
    userSchema,
    WORKER_VERSION,
} from '../shared/contract.ts'
import { freePort, startWorker } from './local-worker.mts'
import { type Answer, bearer, type Client, check, client, finish } from './replay-kit.mts'

const KEEP_SECONDS = 1
const OWN = 'a'.repeat(16)
let published: unknown = null
let requests = 0

const setup = createServer((request, response) => {
    if (request.url !== '/release/release.json') {
        response.writeHead(404).end()
        return
    }
    requests += 1
    if (published === null) {
        response.writeHead(503).end()
        return
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(published))
})
const port = await freePort()
await new Promise<void>((resolve) => setup.listen(port, '127.0.0.1', resolve))
const worker = await startWorker({
    vars: {
        SETUP_URL: `http://127.0.0.1:${port}`,
        WEB_RELEASE: OWN,
        RELEASE_CHECK_SECONDS: String(KEEP_SECONDS),
    },
})
const anonymous = client(worker.base)

function available(answer: Answer) {
    const parsed = upgradeSchema.safeParse(answer.body)
    return parsed.success ? parsed.data.available : null
}

async function later() {
    await sleep(KEEP_SECONDS * 1000 + 200)
}

async function signIn(code: string, name: string) {
    const session = sessionResultSchema.parse(
        (await anonymous.post('/v1/session', { code, name, platform: 'web', mode: 'token' })).body
    )
    return client(worker.base, bearer(session.token ?? ''))
}

async function otherBrowser(owner: Client) {
    const link = codeResultSchema.parse((await owner.post('/v1/codes', { kind: 'link' })).body)
    return signIn(link.code, 'Owner laptop')
}

async function member(owner: Client) {
    const person = userSchema.parse(
        (
            await owner.post('/v1/people', {
                name: 'Sam',
                username: 'sam',
                role: 'member',
                addresses: [],
            })
        ).body
    )
    const invite = codeResultSchema.parse(
        (await owner.post('/v1/codes', { kind: 'invite', userId: person.id })).body
    )
    return signIn(invite.code, 'Sam laptop')
}

async function main() {
    const enrolled = enrollResultSchema.parse(
        (
            await anonymous.post(
                '/v1/devices',
                { name: 'Owner phone', platform: 'ios' },
                bearer(worker.enrollSecret)
            )
        ).body
    )
    const owner = client(worker.base, bearer(enrolled.token))

    check(
        'a setup app that does not answer means no upgrade',
        available(await owner.get('/v1/upgrade')) === false
    )
    published = { worker: WORKER_VERSION, id: OWN }
    await later()
    check(
        'the release that the mailbox has is no upgrade',
        available(await owner.get('/v1/upgrade')) === false
    )

    published = { worker: WORKER_VERSION, id: 'b'.repeat(16) }
    const laptop = await otherBrowser(owner)
    const asked = requests
    check(
        "the owner's other browser gets the answer that the mailbox keeps, without a request to the setup app",
        available(await laptop.get('/v1/upgrade')) === false && requests === asked,
        { requests: requests - asked }
    )
    await later()
    check(
        'later, the mailbox asks again: another mail app for the same Worker is an upgrade',
        available(await laptop.get('/v1/upgrade')) === true && requests === asked + 1,
        { requests: requests - asked }
    )

    published = { worker: WORKER_VERSION + 1, id: 'c'.repeat(16) }
    await later()
    check('and so is a newer Worker', available(await owner.get('/v1/upgrade')) === true)
    published = { worker: WORKER_VERSION - 1, id: 'd'.repeat(16) }
    await later()
    check('an older Worker is not', available(await owner.get('/v1/upgrade')) === false)

    published = { worker: WORKER_VERSION + 1, id: 'e'.repeat(16) }
    await later()
    await owner.get('/v1/upgrade')
    published = null
    await later()
    check(
        'a setup app that stops answering leaves the release that the mailbox knew',
        available(await owner.get('/v1/upgrade')) === true
    )

    const sam = await member(owner)
    check('only an owner can ask', (await sam.get('/v1/upgrade')).status === 403)
}

try {
    await main()
} finally {
    worker.stop()
    setup.close()
}
finish()
