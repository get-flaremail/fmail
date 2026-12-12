// Usage: npm run dev, the phone app's Metro, then node scripts/checks/phone-passwords.mts. The check
// tells what to do on the phone, and waits each time.
import * as z from 'zod/mini'
import { DEV_OWNER } from '../dev-owner.mts'
import { check, eventually, finish, MAIL } from './kit.mts'
import { asOwner, logIn, passwordParamsOf } from './mailbox.mts'

const PHONE_WAIT = 20 * 60_000
const MEMBER = { name: 'Sam Rivera', username: 'phone-sam', address: 'phone-sam@example.test' }
const FIRST = 'sam first password'
const SECOND = 'sam second password'
const devicesSchema = z.array(
    z.object({ platform: z.string(), createdAt: z.number(), userId: z.optional(z.string()) })
)
const peopleSchema = z.array(
    z.object({
        id: z.string(),
        username: z.optional(z.nullable(z.string())),
        hasPassword: z.optional(z.boolean()),
    })
)
const personSchema = z.object({ id: z.string() })
const codeSchema = z.object({ code: z.string() })

async function phoneDevicesOf(userId: string, since: number) {
    const devices = devicesSchema.parse(await asOwner('GET', '/v1/devices'))
    return devices.filter(
        (device) =>
            device.platform !== 'web' && device.userId === userId && device.createdAt >= since
    )
}

async function member() {
    await asOwner('POST', '/v1/addresses', { address: MEMBER.address })
    const people = peopleSchema.parse(await asOwner('GET', '/v1/people'))
    const known = people.find((person) => person.username === MEMBER.username)
    const id =
        known?.id ??
        personSchema.parse(
            await asOwner('POST', '/v1/people', {
                name: MEMBER.name,
                username: MEMBER.username,
                role: 'member',
                addresses: [MEMBER.address],
            })
        ).id
    await asOwner('PUT', `/v1/people/${id}/password`, { password: null })
    return id
}

const hasPassword = async (id: string) =>
    peopleSchema.parse(await asOwner('GET', '/v1/people')).find((person) => person.id === id)
        ?.hasPassword === true

const started = Date.now() - 60_000
const ownerId = personSchema.parse(await asOwner('GET', '/v1/me')).id
console.log(
    `On the phone, choose "Sign In with a Password": the address ${MAIL}, the username "${DEV_OWNER.username}" and the password "${DEV_OWNER.password}".`
)
check(
    "the phone signs in with the owner's username and password, which the web app set",
    await eventually(async () => (await phoneDevicesOf(ownerId, started)).length > 0, PHONE_WAIT)
)

const memberId = await member()
const invitation = codeSchema.parse(
    await asOwner('POST', '/v1/codes', { kind: 'invite', userId: memberId })
).code
console.log('Now add the member\'s account with this invitation, from "Sign In with a Link":')
console.log(`  ${MAIL}/pair#${invitation}`)
console.log(`The phone asks for a password. Choose "${FIRST}".`)
check(
    'a member who joins with an invitation chooses a password on the phone',
    await eventually(() => hasPassword(memberId), PHONE_WAIT)
)
check('the web app signs in with that password', (await logIn(MEMBER.username, FIRST)) === 201)

const firstSalt = (await passwordParamsOf(MEMBER.username)).salt
console.log(`In Settings > Password, change it from "${FIRST}" to "${SECOND}".`)
check(
    'the member changes the password in Settings',
    await eventually(
        async () => (await passwordParamsOf(MEMBER.username)).salt !== firstSalt,
        PHONE_WAIT
    )
)
check('the web app signs in with the new password', (await logIn(MEMBER.username, SECOND)) === 201)
check('and no longer with the old one', (await logIn(MEMBER.username, FIRST)) === 401)
finish()
