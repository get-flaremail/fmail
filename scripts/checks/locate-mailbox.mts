// Usage: npm run dev:offline, then node scripts/checks/locate-mailbox.mts
import { createHash, randomBytes } from 'node:crypto'
import {
    WORKER_BUNDLE_VERSION,
    WORKER_COMPATIBILITY_DATE,
    WORKER_MODULE,
} from '@flaremail/worker/bundle'
import {
    accountIdSchema,
    createBucket,
    deleteWorker,
    zoneIdSchema,
} from '@flaremail/worker/setup/cloudflare/api'
import { MAIN_MODULE, workerUploadMetadata } from '@flaremail/worker/setup/cloudflare/upload'
import type { SetupHost } from '@flaremail/worker/setup/host'
import { INITIAL_SETUP, type Mailbox } from '@flaremail/worker/setup/model'
import { locateMailbox } from '@flaremail/worker/setup/run'
import { offlineUrl } from '../../setup/src/lib/offline.ts'
import { check, finish } from './kit.mts'
import { ACCOUNT, API, control, TOKEN, workers } from './stand-in.mts'

const ACCOUNT_ID = accountIdSchema.parse(ACCOUNT)
const STUDIO = { zoneId: zoneIdSchema.parse('d'.repeat(32)), name: 'studio.test' }
const PHONE_BUCKET = 'fmail-studio-test-one'

const choiceUpdates: unknown[] = []
const host: SetupHost = {
    cloudflare: {
        fetch: (path, init) => {
            const headers = new Headers(init.headers)
            headers.set('authorization', `Bearer ${TOKEN}`)
            return fetch(`${API}${path}`, { ...init, headers })
        },
    },
    choices: {
        get: () => INITIAL_SETUP,
        update: (patch) => {
            choiceUpdates.push(patch)
        },
    },
    device: {
        read: async () => null,
        save: () => Promise.reject(new Error('Locating a mailbox makes no device')),
    },
    deviceInfo: { name: 'Check', platform: 'web' },
    release: { worker: WORKER_BUNDLE_VERSION, web: null },
    uploadWorker: () => Promise.reject(new Error('Locating a mailbox uploads nothing')),
    workerUrl: offlineUrl,
    randomBytes: (length) => new Uint8Array(randomBytes(length)),
    sha256Hex: async (text) => createHash('sha256').update(text).digest('hex'),
}

async function putMailbox(name: string) {
    await createBucket(host.cloudflare, ACCOUNT_ID, name)
    const metadata = workerUploadMetadata({
        compatibilityDate: WORKER_COMPATIBILITY_DATE,
        bucket: name,
        firstInstall: { signingKey: randomBytes(32).toString('base64url') },
        pushUrl: undefined,
        web: null,
    })
    const form = new FormData()
    form.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
    form.set(
        MAIN_MODULE,
        new File([WORKER_MODULE], MAIN_MODULE, { type: 'application/javascript+module' })
    )
    const response = await host.cloudflare.fetch(`/accounts/${ACCOUNT}/workers/scripts/${name}`, {
        method: 'PUT',
        body: form,
    })
    if (!response.ok) throw new Error(`The stand-in refused ${name} (${response.status})`)
}

const kept = (workerName: string): Mailbox => ({
    url: offlineUrl({ name: workerName, subdomain: 'mail-before' }),
    accountId: ACCOUNT_ID,
    workerName,
    bucket: PHONE_BUCKET,
    domains: [STUDIO],
})

const urlOf = async (name: string) =>
    (await workers()).find((worker) => worker.name === name)?.url ?? null

await control('reset', 'POST')
await putMailbox(PHONE_BUCKET)
await putMailbox('fmail-lumen-test-two')

await control(`rename?from=${PHONE_BUCKET}&to=studio-mail`, 'POST')
const renamed = await locateMailbox(host, kept(PHONE_BUCKET))
check(
    'a renamed mailbox is found under its new name',
    renamed?.workerName === 'studio-mail' && renamed.url === (await urlOf('studio-mail')),
    renamed
)

await control('subdomain?name=mail-moved', 'POST')
const moved = await locateMailbox(host, kept('studio-mail'))
check(
    "after the account's workers.dev name changed, the mailbox is found at its new address",
    moved?.workerName === 'studio-mail' && moved.url === (await urlOf('studio-mail')),
    moved
)

await deleteWorker(host.cloudflare, ACCOUNT_ID, 'studio-mail')
const removed = await locateMailbox(host, kept('studio-mail'))
check(
    'a removed mailbox is not taken for the other mailbox in the account',
    removed === null,
    removed
)

check("setup's choices stay as they are", choiceUpdates.length === 0, choiceUpdates)
finish()
