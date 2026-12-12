// Usage:
//   in cloudflare-notifications-vercel: npm run simulator -- <udid of the simulator> [port] [emulator]
//   here: PUSH_URL=http://localhost:8790 npm run dev
//   the phone app's Metro with EXPO_PUBLIC_PUSH_URL=http://localhost:8790
//   then: node scripts/checks/notifications.mts, or PHONE=android node scripts/checks/notifications.mts
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import * as z from 'zod/mini'
import { check, eventually, finish, MAIL } from './kit.mts'
import { asOwner, deliver } from './mailbox.mts'

const RELAY = process.env.RELAY_URL ?? 'http://localhost:8790'
const PHONE = process.env.PHONE === 'android' ? 'android' : 'ios'
const ADB = `${process.env.ANDROID_HOME ?? `${homedir()}/Library/Android/sdk`}/platform-tools/adb`
const APP_PACKAGE = 'com.wrangler.email'
const RECORD_KEY = /key=(?<key>\S+)/u
const RECORD_NUMBER = /\n\s+number=(?<number>\d+)/u
const RECORD_FLAGS = /\n\s+flags=(?<flags>\S+)/u
const TOP_ACTIVITY = /topResumedActivity=.*/u
// expo-notifications takes the app as in front until a moment after its activity pauses
const BACKGROUND_DELAY_MS = 1500
const PHONE_WAIT = 20 * 60_000
const OWNER_ADDRESS = 'me@example.test'
const MEMBER_ADDRESS = 'phone-member@example.test'
const MEMBER = { name: 'Robin Park', username: 'phone-robin' }

const devicesSchema = z.array(
    z.object({
        id: z.string(),
        platform: z.string(),
        createdAt: z.number(),
        push: z.boolean(),
        userId: z.optional(z.string()),
    })
)
const peopleSchema = z.array(z.object({ id: z.string(), username: z.nullable(z.string()) }))
const personSchema = z.object({ id: z.string() })
const codeSchema = z.object({ code: z.string() })
const bodySchema = z.object({
    devices: z.optional(z.array(z.string())),
    counts: z.optional(z.record(z.string(), z.number())),
})
const apnsSchema = z.object({
    aps: z.object({
        alert: z.optional(
            z.object({ subtitle: z.optional(z.string()), body: z.optional(z.string()) })
        ),
        'mutable-content': z.optional(z.number()),
    }),
    body: bodySchema,
})
const fcmSchema = z.object({
    data: z.object({
        subtitle: z.optional(z.string()),
        message: z.optional(z.string()),
        body: z.string(),
    }),
})

// One notification as the phone gets it. iOS runs the app's notification service extension only
// when the message asks for it, and Android gives every message to the app.
interface Notified {
    subtitle: string | undefined
    lines: string[]
    runsApp: boolean
    devices: string[]
    counts: Record<string, number>
}

function jsonOf(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}

function notifiedOf(entry: unknown): Notified[] {
    if (PHONE === 'ios') {
        const apns = apnsSchema.safeParse(entry).data
        if (!apns) return []
        const { devices = [], counts = {} } = apns.body
        const { alert, 'mutable-content': mutable } = apns.aps
        const lines = [alert?.subtitle, alert?.body].filter((line) => line !== undefined)
        return [{ subtitle: alert?.subtitle, lines, runsApp: mutable === 1, devices, counts }]
    }
    const fcm = fcmSchema.safeParse(entry).data
    const body = fcm && bodySchema.safeParse(jsonOf(fcm.data.body)).data
    if (!body) return []
    const { devices = [], counts = {} } = body
    const lines = fcm.data.message?.split('\n') ?? []
    return [{ subtitle: fcm.data.subtitle, lines, runsApp: true, devices, counts }]
}

const sent = async () =>
    z
        .array(z.unknown())
        .parse(await (await fetch(`${RELAY}/sent`)).json())
        .flatMap(notifiedOf)

const adb = (...args: string[]) => execFileSync(ADB, args, { encoding: 'utf8' })

// The app's notifications on the emulator, by their keys and numbers. Launchers leave out the
// summary of a group, which Android adds for several notifications of an app.
function shownOnEmulator() {
    const dump = adb('shell', 'dumpsys', 'notification', '--noredact')
    const list = dump.slice(dump.indexOf('Notification List:'), dump.indexOf('mArchive='))
    return list
        .split('NotificationRecord(')
        .filter((record) => record.includes(`pkg=${APP_PACKAGE} `))
        .filter((record) => !RECORD_FLAGS.exec(record)?.groups?.flags?.includes('GROUP_SUMMARY'))
        .map((record) => ({
            key: RECORD_KEY.exec(record)?.groups?.key ?? '',
            number: Number(RECORD_NUMBER.exec(record)?.groups?.number ?? 0),
        }))
}

// Launchers that show a number add up the numbers of the app's notifications, one at least for each
const emulatorBadge = () =>
    shownOnEmulator().reduce((sum, { number }) => sum + Math.max(1, number), 0)

async function quietEmulator() {
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
    const inFront = () =>
        TOP_ACTIVITY.exec(adb('shell', 'dumpsys', 'activity', 'activities'))?.[0].includes(
            APP_PACKAGE
        ) ?? false
    await eventually(async () => !inFront(), 10_000)
    await new Promise((resolve) => setTimeout(resolve, BACKGROUND_DELAY_MS))
    // the emulator's shell reads the key's bars as pipes
    for (const { key } of shownOnEmulator()) {
        adb('shell', 'cmd', 'notification', 'snooze', '--for', '3600000', `'${key}'`)
    }
}

async function phone({ ownerId, memberId }: { ownerId: string; memberId: string }) {
    const devices = devicesSchema.parse(await asOwner('GET', '/v1/devices'))
    const taking = devices.filter((device) => device.platform === PHONE && device.push)
    const owner = taking.find((device) => device.userId === ownerId)?.id
    const robin = taking.find((device) => device.userId === memberId)?.id
    return owner && robin ? { owner, robin } : null
}

async function takesNotifications(id: string) {
    const devices = devicesSchema.parse(await asOwner('GET', '/v1/devices'))
    return devices.some((device) => device.id === id && device.push)
}

async function notifiedFor(to: string, subject: string) {
    const before = (await sent()).length
    await deliver({ from: 'dana@sender.test', to, subject })
    await eventually(async () => (await sent()).length > before, 10_000)
    return (await sent()).slice(before)
}

const devicesOf = (notification: Notified | undefined) =>
    [...(notification?.devices ?? [])].sort().join()

async function member() {
    await asOwner('POST', '/v1/addresses', { address: MEMBER_ADDRESS })
    const people = peopleSchema.parse(await asOwner('GET', '/v1/people'))
    const known = people.find((person) => person.username === MEMBER.username)
    if (known) return known.id
    const person = personSchema.parse(
        await asOwner('POST', '/v1/people', {
            ...MEMBER,
            role: 'member',
            addresses: [MEMBER_ADDRESS],
        })
    )
    return person.id
}

const people = {
    ownerId: personSchema.parse(await asOwner('GET', '/v1/me')).id,
    memberId: await member(),
}
if (!(await phone(people))) {
    const link = codeSchema.parse(await asOwner('POST', '/v1/codes', { kind: 'link' })).code
    const invitation = codeSchema.parse(
        await asOwner('POST', '/v1/codes', { kind: 'invite', userId: people.memberId })
    ).code
    console.log('On the phone, sign in with the owner\'s link, from "Sign In with a Link":')
    console.log(`  ${MAIL}/pair#${link}`)
    console.log('Then add the member\'s account with this invitation, from "Add Another Account":')
    console.log(`  ${MAIL}/pair#${invitation}`)
    console.log('Then turn on notifications in Settings > Notifications.')
}
check(
    "both of the phone's accounts take notifications",
    await eventually(async () => (await phone(people)) !== null, PHONE_WAIT)
)
const { owner, robin } = (await phone(people)) ?? { owner: '', robin: '' }
const both = [owner, robin].sort().join()
if (PHONE === 'android') await quietEmulator()

const shared = await notifiedFor(MEMBER_ADDRESS, 'For both accounts')
check(
    "mail to the member's address makes one notification on the phone, for both accounts",
    shared.length === 1 && devicesOf(shared[0]) === both,
    shared
)
check(
    'it shows the subject and the start of the message, and not the address that the mail came to',
    shared[0]?.lines.join('\n') === 'For both accounts\nSent by a check.' &&
        !JSON.stringify(shared[0]).includes(MEMBER_ADDRESS),
    shared
)
check(
    "it brings both accounts' counts to the app, for the badge",
    shared[0]?.runsApp === true &&
        Object.keys(shared[0]?.counts ?? {})
            .sort()
            .join() === both,
    shared
)
const ownerOnly = await notifiedFor(OWNER_ADDRESS, 'For the owner')
check(
    "mail to the owner's address makes one notification, for the owner's account",
    ownerOnly.length === 1 && devicesOf(ownerOnly[0]) === owner,
    ownerOnly
)
if (PHONE === 'android') {
    const unread = (ownerOnly[0]?.counts[owner] ?? 0) + (shared[0]?.counts[robin] ?? 0)
    check(
        "the numbers of the phone's notifications add up to the unread mail of both accounts",
        await eventually(async () => emulatorBadge() === unread, 10_000),
        { shown: shownOnEmulator(), unread }
    )
}

console.log(
    'In the member\'s account, turn off "Notifications for this account" in Settings > Notifications.'
)
check(
    "the member's account turns its notifications off on the phone",
    await eventually(async () => !(await takesNotifications(robin)), PHONE_WAIT)
)
const memberOff = await notifiedFor(MEMBER_ADDRESS, 'While the member is off')
check(
    "then mail to the member's address makes one notification, for the owner's account alone",
    memberOff.length === 1 && devicesOf(memberOff[0]) === owner,
    memberOff
)
console.log('Now turn them on again.')
check('and turns them on again', await eventually(() => takesNotifications(robin), PHONE_WAIT))
const memberOn = await notifiedFor(MEMBER_ADDRESS, 'With the member on again')
check(
    'then mail to their address is for both accounts again',
    memberOn.length === 1 && devicesOf(memberOn[0]) === both,
    memberOn
)
finish()
