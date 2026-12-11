import { readFileSync } from 'node:fs'
import { seedMailbox } from '../testing/seed.ts'

const COUNT = Number(process.argv[2] ?? 5000)
const BASE = process.argv[3] ?? 'http://localhost:8787'
const devVars = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
const ENROLL_SECRET = devVars.match(/^ENROLL_SECRET=(.+)$/mu)?.[1] ?? ''

const enroll = await fetch(`${BASE}/v1/devices`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Simulator', platform: 'ios' }),
    headers: { authorization: `Bearer ${ENROLL_SECRET}`, 'content-type': 'application/json' },
})
const enrolled: unknown = await enroll.json()
const token =
    typeof enrolled === 'object' && enrolled !== null && 'token' in enrolled ? enrolled.token : null
if (typeof token !== 'string') throw new Error(`Enrollment failed: ${JSON.stringify(enrolled)}`)

console.log(`Delivering the corpus and ${COUNT} conversations`)
await seedMailbox({
    base: BASE,
    token,
    count: COUNT,
    onProgress: (done, total) => {
        if (done % 500 === 0) console.log(`  ${done} of ${total}`)
    },
})

const link = new URL('fmail://dev/worker')
link.searchParams.set('url', BASE)
link.searchParams.set('token', token)
console.log(`Open in the simulator:\nxcrun simctl openurl booted '${link}'`)
