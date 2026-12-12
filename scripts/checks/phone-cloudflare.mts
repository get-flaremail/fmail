// Usage: npm run dev:offline, then node scripts/checks/phone-cloudflare.mts. The phone app's Metro
// needs EXPO_PUBLIC_CLOUDFLARE_API=http://localhost:8788/client/v4 and
// EXPO_PUBLIC_WORKERS_DEV=localhost:8801. The check tells what to do on the phone, and waits.
import { createHash } from 'node:crypto'
import * as z from 'zod/mini'
import { check, eventually, finish } from './kit.mts'
import { ACCOUNT, control } from './stand-in.mts'

const FIRST_TOKEN = 'first-token-0123456789abcdefghij'
const SECOND_TOKEN = 'second-token-0123456789abcdefghi'
const SECOND_ACCOUNT = 'e'.repeat(32)
const PHONE_WAIT = 20 * 60_000
const PHONE = /\((?:ios|android)\)$/u

const workersSchema = z.array(
    z.object({
        name: z.string(),
        account: z.string(),
        bucket: z.nullable(z.string()),
        url: z.nullable(z.string()),
    })
)
const servedSchema = z.array(
    z.object({ worker: z.string(), method: z.string(), path: z.string(), agent: z.string() })
)
const refusedSchema = z.array(z.object({ path: z.string(), session: z.string() }))
const timesSchema = z.array(z.object({ worker: z.string(), agent: z.string(), at: z.number() }))

const sessionOf = (token: string) =>
    createHash('sha256').update(`Bearer ${token}`).digest('hex').slice(0, 8)

async function workerOf(account: string) {
    const all = workersSchema.parse(await control('workers'))
    return all.find((worker) => worker.account === account) ?? null
}

async function fromPhone(worker: string) {
    const served = servedSchema.parse(await control('served'))
    return served.filter((each) => each.worker === worker && PHONE.test(each.agent))
}

async function phoneReads(account: string) {
    const worker = await workerOf(account)
    return worker !== null && (await fromPhone(worker.name)).some((each) => each.path === '/v1/me')
}

const refused = async () => refusedSchema.parse(await control('refused'))

async function firstAt(list: 'served' | 'missed', worker: string, after: number) {
    const requests = timesSchema.parse(await control(list))
    const first = requests.find(
        (each) => each.worker === worker && PHONE.test(each.agent) && each.at >= after
    )
    return first?.at ?? null
}

await control('reset', 'POST')

console.log(
    `On the phone, choose Add Another Account, then Connect Cloudflare, with the API token ${FIRST_TOKEN}, and the domain studio.test.`
)
console.log(
    'Setup connects this device, and then asks about a DMARC record. There, close the app, and open it again.'
)
const ended = await eventually(async () => {
    const worker = await workerOf(ACCOUNT)
    return (
        worker !== null &&
        (await fromPhone(worker.name)).some(
            (each) => each.method === 'DELETE' && each.path === '/v1/session'
        )
    )
}, PHONE_WAIT)
check(
    'after setup stopped there, the phone ends the session that setup began, at its next launch',
    ended
)

await control('reset', 'POST')
console.log(
    `Now set up a mailbox in the first account: Add Another Account, Connect Cloudflare, the token ${FIRST_TOKEN}, and studio.test.`
)
check(
    'the phone sets up a mailbox in the first account',
    await eventually(() => phoneReads(ACCOUNT), PHONE_WAIT)
)
console.log(
    `Then one in the second account: Add Another Account, Connect Cloudflare, the token ${SECOND_TOKEN}, and works.test.`
)
check(
    'and one in the second account',
    await eventually(() => phoneReads(SECOND_ACCOUNT), PHONE_WAIT)
)

const listed = async () =>
    Number(Reflect.get(Object(await control('calls')), 'listDestinations') ?? 0)
const listedBefore = await listed()
console.log('Switch to the account of studio.test, and open Settings, then Verified Recipients.')
await eventually(async () => (await listed()) > listedBefore, PHONE_WAIT)
const tokens = { [sessionOf(FIRST_TOKEN)]: 'first', [sessionOf(SECOND_TOKEN)]: 'second' }
check(
    "no Cloudflare call went with the token of the other account, so the first account's screens work",
    (await refused()).length === 0,
    (await refused()).map((each) => `${tokens[each.session] ?? each.session}: ${each.path}`)
)

const before = (await workerOf(SECOND_ACCOUNT))?.name ?? ''
const requests = async () => (await fromPhone(before)).length
const seen = await requests()
console.log('Switch to the account of works.test.')
await eventually(async () => (await requests()) > seen, PHONE_WAIT)
const renamedAt = Date.now()
await control(`rename?from=${before}&to=works-mail`, 'POST')
console.log('The owner renamed the Worker. Pull down the inbox.')
const arrived = await eventually(
    async () => (await firstAt('served', 'works-mail', renamedAt)) !== null,
    PHONE_WAIT
)
const missedAt = await firstAt('missed', before, renamedAt)
const servedAt = await firstAt('served', 'works-mail', renamedAt)
const seconds = missedAt !== null && servedAt !== null ? (servedAt - missedAt) / 1000 : null
check(
    `the phone reads the moved mailbox within 5 seconds after it finds the old address empty (${seconds?.toFixed(1)} s)`,
    arrived && seconds !== null && seconds <= 5
)
finish()
