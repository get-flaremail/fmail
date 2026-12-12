// Usage: npm run dev, the phone app's Metro, then
// SIM_UDID=<simulator> node scripts/checks/phone-people.mts, or ANDROID_SERIAL=<emulator> for
// Android. The check tells what to do on the phone, and waits each time. It reads the invitation
// that the phone shares from the simulator's pasteboard, or from Android's share sheet.
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import * as z from 'zod/mini'
import { check, eventually, finish, MAIL } from './kit.mts'
import { asOwner, joinWith, logIn } from './mailbox.mts'

const PHONE_WAIT = 20 * 60_000
const PERSON = { name: 'Alex Kim', username: 'phone-alex', address: 'phone-alex@example.test' }
const RENAMED = 'Alex Kim Lee'
const PASSWORD = 'alex first password'

const udid = process.env.SIM_UDID
const SHARED_LINK = /text="(?<link>[^"]*\/pair#[^"]*)"/u
const ADB = `${process.env.ANDROID_HOME ?? `${homedir()}/Library/Android/sdk`}/platform-tools/adb`
if (!(udid || process.env.ANDROID_SERIAL)) {
    throw new Error(
        'Set SIM_UDID to the simulator, or ANDROID_SERIAL to the emulator, of the phone app'
    )
}

const peopleSchema = z.array(
    z.object({
        id: z.string(),
        name: z.string(),
        role: z.string(),
        addresses: z.array(z.string()),
        username: z.optional(z.nullable(z.string())),
        hasPassword: z.optional(z.boolean()),
    })
)

const person = async () =>
    peopleSchema
        .parse(await asOwner('GET', '/v1/people'))
        .find((one) => one.username === PERSON.username)

function pasteboard() {
    if (udid) return execFileSync('xcrun', ['simctl', 'pbpaste', udid], { encoding: 'utf8' }).trim()
    const screen = execFileSync(ADB, ['exec-out', 'uiautomator', 'dump', '/dev/tty'], {
        encoding: 'utf8',
    })
    return SHARED_LINK.exec(screen)?.groups?.link ?? ''
}

await asOwner('POST', '/v1/addresses', { address: PERSON.address })
const left = await person()
if (left) await asOwner('DELETE', `/v1/people/${left.id}`)

const before = pasteboard()
console.log(
    `On the phone, as the owner, open Settings > People and add ${PERSON.name}: the username "${PERSON.username}", a member with the address ${PERSON.address}, and no password.`
)
check(
    'the owner adds a member without a password',
    await eventually(async () => {
        const added = await person()
        return (
            added?.role === 'member' &&
            added.addresses.join() === PERSON.address &&
            added.hasPassword === false
        )
    }, PHONE_WAIT)
)

console.log('The phone offers the invitation. Choose Copy.')
const linkStart = `${MAIL}/pair#`
// Android's share sheet can be gone, or moving, at the next read
let shared = ''
check(
    "the phone shares an invitation at the mailbox's address",
    await eventually(async () => {
        shared = pasteboard()
        return shared !== before && shared.startsWith(linkStart)
    }, PHONE_WAIT)
)
check(
    'the invitation signs in as the new person',
    (await joinWith(shared.slice(linkStart.length))) === (await person())?.id
)

console.log(`Change ${PERSON.name}: the name "${RENAMED}", and the role Owner.`)
check(
    'the owner changes the name and the role',
    await eventually(async () => {
        const changed = await person()
        return changed?.name === RENAMED && changed.role === 'owner'
    }, PHONE_WAIT)
)

console.log(`Set a password for ${RENAMED}: "${PASSWORD}".`)
check(
    'the owner sets their password',
    await eventually(async () => (await person())?.hasPassword === true, PHONE_WAIT)
)
check('they sign in with it', (await logIn(PERSON.username, PASSWORD)) === 201)

console.log(`Remove ${RENAMED}.`)
check(
    'the owner removes them',
    await eventually(async () => (await person()) === undefined, PHONE_WAIT)
)
finish()
