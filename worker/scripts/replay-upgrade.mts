import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as z from 'zod/mini'
import { deviceSchema, meSchema, threadPageSchema, userSchema } from '../shared/contract.ts'
import { startWorker } from './local-worker.mts'
import { bearer, check, client, deliver, finish, waitFor } from './replay-kit.mts'

const ME = 'me@example.test'
const root = fileURLToPath(new URL('..', import.meta.url))
const folder = mkdtempSync(join(tmpdir(), 'mail-upgrade-'))
const state = join(folder, 'state')
const secrets = {
    SIGNING_KEY: randomBytes(32).toString('base64url'),
    ENROLL_SECRET: randomBytes(32).toString('base64url'),
}

const released = z
    .object({ version: z.number(), compatibilityDate: z.string(), commit: z.string() })
    .parse(JSON.parse(readFileSync(join(root, 'testing/released/worker.json'), 'utf8')))

// wrangler watches the folder of a prebuilt module, and reloads it when anything there changes,
// such as the state
function releasedConfig() {
    const module = join(folder, 'worker')
    mkdirSync(module)
    copyFileSync(join(root, 'testing/released/worker.js'), join(module, 'index.js'))
    const current = readFileSync(join(root, 'wrangler.jsonc'), 'utf8')
    const config = join(module, 'wrangler.jsonc')
    writeFileSync(
        config,
        current
            .replace(
                '"main": "src/index.ts"',
                '"main": "index.js", "no_bundle": true, "find_additional_modules": false'
            )
            .replace(
                /"compatibility_date": "[\d-]+"/u,
                `"compatibility_date": "${released.compatibilityDate}"`
            )
            .replace('"$schema": "../node_modules/wrangler/config-schema.json",', '')
    )
    return config
}

function step(text: string) {
    console.log(`· ${text}`)
}

async function subjects(token: string, base: string) {
    const page = threadPageSchema.safeParse(
        (await client(base, bearer(token)).get('/v1/threads?view=inbox')).body
    )
    return page.success ? page.data.threads : []
}

async function main() {
    step(`Worker ${released.version} of the released phone app (commit ${released.commit})`)
    const old = await startWorker({ vars: secrets, config: releasedConfig(), state })
    const anonymous = client(old.base)
    const enrolled = z
        .object({ token: z.string(), deviceId: z.string() })
        .parse(
            (
                await anonymous.post(
                    '/v1/devices',
                    { name: 'Old phone', platform: 'ios' },
                    bearer(secrets.ENROLL_SECRET)
                )
            ).body
        )
    for (const [to, subject] of [
        [ME, 'Before the upgrade'],
        ['me+list@example.test', 'To a plus address'],
        ['shop@example.test', 'For the shop'],
    ] as const) {
        await deliver(old.base, {
            from: 'Alice <alice@sender.test>',
            to,
            subject,
            messageId: `<${subject.replaceAll(' ', '-')}@sender.test>`,
        })
    }
    await waitFor(async () => (await subjects(enrolled.token, old.base)).length === 3)
    const before = await subjects(enrolled.token, old.base)
    const oldOwner = client(old.base, bearer(enrolled.token))
    const settings = z
        .record(z.string(), z.unknown())
        .parse((await oldOwner.get('/v1/settings')).body)
    await oldOwner.put('/v1/settings', { ...settings, addresses: ['Routed@example.test'] })
    check(
        `Worker ${released.version} holds three conversations`,
        before.length === 3,
        before.length
    )
    await old.stop()
    step('this version, on the same state')

    const current = await startWorker({ vars: secrets, state })
    const owner = client(current.base, bearer(enrolled.token))
    const me = meSchema.safeParse((await owner.get('/v1/me')).body)
    check('the old device still signs in, as the owner', me.success && me.data.role === 'owner', me)
    check(
        'the mailbox has the addresses that had mail, and the one that the old app routed',
        JSON.stringify(me.data?.addresses) ===
            JSON.stringify([ME, 'routed@example.test', 'shop@example.test']),
        me.data?.addresses
    )
    const people = z.array(userSchema).safeParse((await owner.get('/v1/people')).body)
    check(
        'the mailbox has exactly one person, its owner',
        people.success && people.data.length === 1 && people.data[0]?.role === 'owner',
        people.success ? people.data : people.error
    )
    const devices = z.array(deviceSchema).safeParse((await owner.get('/v1/devices')).body)
    check(
        "the old device is the owner's",
        devices.success && devices.data.length === 1 && devices.data[0]?.userId === me.data?.id,
        devices.success ? devices.data : devices.error
    )
    const after = await subjects(enrolled.token, current.base)
    check(
        'every conversation is still there',
        after.length === before.length &&
            before.every((thread) =>
                after.some((kept) => kept.id === thread.id && kept.subject === thread.subject)
            ),
        {
            before: before.map((thread) => thread.subject),
            after: after.map((thread) => thread.subject),
        }
    )
    check(
        'a conversation of a plus address now belongs to its base address',
        after.find((thread) => thread.subject === 'To a plus address')?.ownAddress === ME,
        after.map((thread) => thread.ownAddress)
    )
    const bySender = threadPageSchema.safeParse(
        (await owner.get(`/v1/search?q=${encodeURIComponent('from:alice')}`)).body
    )
    check(
        'search finds the mail from before the upgrade by its sender',
        bySender.success && bySender.data.threads.length === before.length,
        bySender.success ? bySender.data.threads.map((thread) => thread.subject) : bySender.error
    )
    await deliver(current.base, {
        from: 'Alice <alice@sender.test>',
        to: ME,
        subject: 'Before the upgrade',
        messageId: '<Before-the-upgrade@sender.test>',
    })
    const redelivered = await subjects(enrolled.token, current.base)
    check(
        'a message from before the upgrade, delivered again, is stored once',
        redelivered.filter((thread) => thread.subject === 'Before the upgrade').length === 1 &&
            redelivered.find((thread) => thread.subject === 'Before the upgrade')?.messageCount ===
                1,
        redelivered.map((thread) => [thread.subject, thread.messageCount])
    )
    await deliver(current.base, {
        from: 'Alice <alice@sender.test>',
        to: ME,
        subject: 'Re: Before the upgrade',
        messageId: '<reply-after@sender.test>',
        inReplyTo: '<Before-the-upgrade@sender.test>',
    })
    const joined = await waitFor(async () =>
        (await subjects(enrolled.token, current.base)).some(
            (thread) => thread.subject === 'Before the upgrade' && thread.messageCount === 2
        )
    )
    check('a reply joins a conversation from before the upgrade', joined)
    await current.stop()
}

try {
    await main()
} finally {
    rmSync(folder, { recursive: true, force: true })
}
finish()
