// Usage: npm run dev, the phone app's Metro, then node scripts/checks/phone-approve.mts. The check
// tells what to do on the phone, and waits each time. A code lasts five minutes.
import * as z from 'zod/mini'
import { check, finish, MAIL } from './kit.mts'
import { asOwner } from './mailbox.mts'

const CODE_LIFETIME = 5 * 60_000
const JSON_HEADERS = { 'content-type': 'application/json' }

const startSchema = z.object({ code: z.string(), secret: z.string() })
const claimSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('waiting') }),
    z.object({
        kind: z.literal('approved'),
        session: z.object({ userId: z.string(), token: z.string() }),
    }),
])

async function newBrowser(name: string) {
    const response = await fetch(`${MAIL}/v1/pairings`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ name, platform: 'web' }),
    })
    return startSchema.parse(await response.json())
}

async function approvedAs(secret: string) {
    const response = await fetch(`${MAIL}/v1/pairings/claim`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ secret, mode: 'token' }),
    })
    const claim = claimSchema.parse(await response.json())
    if (claim.kind === 'waiting') return null
    await fetch(`${MAIL}/v1/session`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${claim.session.token}` },
    })
    return claim.session.userId
}

async function approvalOf(secret: string) {
    const ends = Date.now() + CODE_LIFETIME
    while (Date.now() < ends) {
        const approved = await approvedAs(secret)
        if (approved) return approved
        await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    return null
}

const ownerId = z.object({ id: z.string() }).parse(await asOwner('GET', '/v1/me')).id

const first = await newBrowser('Check browser')
console.log(
    `On the phone, as the owner, open Settings > Devices > Approve a Sign-In, type the code ${first.code}, and approve "Check browser".`
)
check('the owner lets a browser in with its code', (await approvalOf(first.secret)) === ownerId)

const second = await newBrowser('Second check browser')
console.log(
    `Now switch to Sam Rivera, open Settings > Devices > Approve a Sign-In, and paste the link of the browser's QR code: ${MAIL}/approve#${second.code}`
)
console.log('The phone asks which person lets the browser in. Choose Owner, and approve.')
check(
    "a QR code's link lets the phone choose which of its people approves",
    (await approvalOf(second.secret)) === ownerId
)
finish()
