import { APP_ID, type Health, settingsSchema, TOUCH_INTERVAL_MS } from '@flaremail/worker/contract'
import * as api from '@flaremail/worker/setup/cloudflare/api'
import {
    type CloudflareTransport,
    cloudflareAnswer,
    ServiceLimitError,
    TokenMissingError,
} from '@flaremail/worker/setup/cloudflare/request'
import type { SetupHost } from '@flaremail/worker/setup/host'
import { fetchOrOffline, OfflineError } from '@flaremail/worker/setup/http'
import { type MailEndpoint, MailError, mailClient } from '@flaremail/worker/setup/mail'
import { INITIAL_SETUP, type Mailbox, type SetupChoices } from '@flaremail/worker/setup/model'
import { createSetup } from '@flaremail/worker/setup/run'
import { useSyncExternalStore } from 'react'
import * as z from 'zod/mini'
import { browserStorage } from '#ui/lib/storage.ts'
import { offlineUrl } from './offline.ts'
import { base64Of, loadRelease, releaseFileBytes } from './release.ts'
import {
    batchAnswerSchema,
    MAX_BATCH,
    serverErrorSchema,
    UPLOAD_TOKEN_HEADER,
    type WorkerHealth,
    workerHealthSchema,
} from './server-contract.ts'

const OFFLINE = import.meta.env.MODE === 'offline'

// Cloudflare's error when the setup app's own Worker has used up the day's requests
const DAILY_LIMIT = '1027'

async function ownError(response: Response) {
    if (response.status === 429) {
        const text = await response.clone().text()
        if (text.includes(DAILY_LIMIT)) throw new ServiceLimitError()
    }
    if (response.ok) return
    let json: unknown
    try {
        json = await response.clone().json()
    } catch {
        return
    }
    const own = serverErrorSchema.safeParse(json)
    if (!own.success) return
    if (own.data.error.code === 'token_missing') throw new TokenMissingError()
    throw new Error(own.data.error.message)
}

export async function server(path: string, init: RequestInit = {}) {
    const response = await fetchOrOffline('The setup service', path, init)
    await ownError(response)
    return response
}

const READS_KEY = 'fmail-setup-reads-v1'
let early = new Map<string, Promise<Response>>()

function rememberedReads(): string[] {
    try {
        const reads: unknown = JSON.parse(localStorage.getItem(READS_KEY) ?? '[]')
        return Array.isArray(reads) ? reads.filter((read) => typeof read === 'string') : []
    } catch {
        return []
    }
}

function rememberRead(path: string) {
    const reads = rememberedReads()
    if (reads.includes(path) || reads.length >= MAX_BATCH) return
    browserStorage.setItem(READS_KEY, JSON.stringify([...reads, path]))
}

function readEarly() {
    const paths = rememberedReads()
    browserStorage.removeItem(READS_KEY)
    if (paths.length === 0) return
    const answers = server('/api/cloudflare', {
        method: 'POST',
        body: JSON.stringify({ paths }),
        headers: { 'content-type': 'application/json' },
    }).then(async (response) => batchAnswerSchema.parse(await response.json()).answers)
    early = new Map(
        paths.map((path, index) => {
            const answer = answers.then((list) => {
                const item = list[index]
                if (!item) throw new Error('The batch has no answer for this read')
                return new Response(item.body, {
                    status: item.status,
                    headers: { 'content-type': 'application/json' },
                })
            })
            answer.catch(() => undefined)
            return [path, answer]
        })
    )
}

const cloudflare: CloudflareTransport = {
    fetch: async (path, init) => {
        if (init.method !== 'GET') {
            early = new Map()
            return server(`/api/cloudflare${path}`, init)
        }
        rememberRead(path)
        const answer = early.get(path)
        early.delete(path)
        if (answer) {
            try {
                return await answer
            } catch {}
        }
        return server(`/api/cloudflare${path}`, init)
    },
}

const uploadAnswerSchema = z.object({ jwt: z.optional(z.nullable(z.string())) })

async function uploadFiles(accountId: api.AccountId, name: string) {
    const release = await loadRelease()
    const manifest = Object.fromEntries(
        release.files.map((file) => [file.path, { hash: file.hash, size: file.size }])
    )
    const started = await api.startFileUpload(cloudflare, accountId, name, manifest)
    let token = started.token
    for (const group of started.buckets) {
        const form = new FormData()
        for (const hash of group) {
            const file = release.files.find((item) => item.hash === hash)
            if (!file) throw new Error('Cloudflare asked for a file that the release does not have')
            const bytes = await releaseFileBytes(file)
            form.set(hash, new File([base64Of(bytes)], hash, { type: file.type }))
        }
        const response = await server(`/api/worker/files?account=${accountId}`, {
            method: 'POST',
            body: form,
            headers: { [UPLOAD_TOKEN_HEADER]: token },
        })
        token = (await cloudflareAnswer(response, uploadAnswerSchema)).jwt ?? token
    }
    return { files: token, release: release.id, headers: release.headers }
}

const domainsSchema = z.array(z.object({ zoneId: api.zoneIdSchema, name: z.string() }))

const removalSchema = z.object({
    mailbox: z.object({
        url: z.string(),
        accountId: api.accountIdSchema,
        workerName: z.string(),
        bucket: z.string(),
        domains: domainsSchema,
    }),
    choices: z.object({ deleteMail: z.boolean(), removeSending: z.boolean() }),
    replaced: settingsSchema.shape.replacedRules,
})

const choicesSchema = z.object({
    accountId: z.nullable(api.accountIdSchema),
    domains: domainsSchema,
    workerName: z.nullable(z.string()),
    stage: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('installing') }),
        z.object({ kind: z.literal('installed') }),
        z.object({ kind: z.literal('removing'), removal: removalSchema }),
    ]),
    sending: z.nullable(z.boolean()),
    catchAll: z.nullable(
        z.object({
            zoneId: api.zoneIdSchema,
            seen: z.string(),
            decision: z.discriminatedUnion('kind', [
                z.object({ kind: z.literal('app') }),
                z.object({ kind: z.literal('appAndForward'), to: z.string() }),
            ]),
        })
    ),
    rulesChangedAt: z.number(),
})

const olderChoicesSchema = z.object({
    accountId: z.nullable(api.accountIdSchema),
    domains: domainsSchema,
    workerName: z.nullable(z.string()),
    rulesChangedAt: z.number(),
})

const CHOICES_KEY = 'fmail-setup-choices-v1'

function storedChoices(): SetupChoices {
    let stored: unknown
    try {
        stored = JSON.parse(localStorage.getItem(CHOICES_KEY) ?? '')
    } catch {
        return INITIAL_SETUP
    }
    const parsed = choicesSchema.safeParse(stored)
    if (parsed.success) return parsed.data
    const older = olderChoicesSchema.safeParse(stored)
    return older.success ? { ...INITIAL_SETUP, ...older.data } : INITIAL_SETUP
}

let choices = storedChoices()
const choiceListeners = new Set<() => void>()

function setChoices(next: SetupChoices) {
    choices = next
    for (const listener of choiceListeners) listener()
}

globalThis.addEventListener('storage', (event) => {
    if (event.key === CHOICES_KEY) setChoices(storedChoices())
})

export function updateChoices(patch: Partial<SetupChoices>) {
    setChoices({ ...choices, ...patch })
    browserStorage.setItem(CHOICES_KEY, JSON.stringify(choices))
}

export function forgetChoices() {
    setChoices(INITIAL_SETUP)
    browserStorage.removeItem(CHOICES_KEY)
}

export const currentChoices = () => choices

export const useChoices = () =>
    useSyncExternalStore((listener) => {
        choiceListeners.add(listener)
        return () => {
            choiceListeners.delete(listener)
        }
    }, currentChoices)

const SERVER_LOOK_MS = 15_000
let lastServerLook = 0

async function serverHealth(url: string, notYet: Error): Promise<Health> {
    if (Date.now() - lastServerLook < SERVER_LOOK_MS) throw notYet
    lastServerLook = Date.now()
    const query = new URLSearchParams({ url })
    let seen: WorkerHealth
    try {
        const response = await server(`/api/worker/health?${query}`)
        seen = workerHealthSchema.parse(await response.json())
    } catch {
        throw notYet
    }
    if (seen.kind === 'ok') return { app: APP_ID, version: seen.version, web: seen.web }
    if (seen.kind === 'limit') {
        throw new MailError({
            status: 429,
            code: 'worker_limit',
            message: 'The Worker requests of today are used up',
        })
    }
    throw notYet
}

async function healthOf(url: string): Promise<Health> {
    try {
        return await directHealth(url)
    } catch (error) {
        if (!(error instanceof OfflineError)) throw error
        return serverHealth(url, error)
    }
}

const directHealth = mailClient(undefined).health

const SETUP_DEVICE = { name: 'FlareMail setup', platform: 'web' } satisfies SetupHost['deviceInfo']

let deviceToken: string | null = null

export const deviceTokenNow = () => deviceToken

export function endpointOf(mailbox: Mailbox): MailEndpoint {
    const token = deviceTokenNow()
    if (!token) throw new Error('This page is not connected to the mailbox.')
    return { url: mailbox.url, token }
}

let release: SetupHost['release'] = { worker: 0, web: null }

const host: SetupHost = {
    cloudflare,
    choices: { get: currentChoices, update: updateChoices },
    device: {
        read: async () => deviceToken,
        save: async (token) => {
            deviceToken = token
        },
    },
    deviceInfo: SETUP_DEVICE,
    get release() {
        return release
    },
    uploadWorker: async ({ accountId, name, bucket, firstInstall }) => {
        const files = await uploadFiles(accountId, name)
        const response = await server('/api/worker', {
            method: 'PUT',
            body: JSON.stringify({ accountId, name, bucket, firstInstall, ...files }),
            headers: { 'content-type': 'application/json' },
        })
        await cloudflareAnswer(response, z.unknown())
    },
    ...(OFFLINE ? { workerUrl: offlineUrl } : {}),
    health: healthOf,
    runner: (run) =>
        oneTabAtATime(async () => {
            const loaded = await loadRelease()
            release = { worker: loaded.worker, web: loaded.id }
            setChoices(storedChoices())
            readEarly()
            await run()
        }),
    randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
    sha256Hex: async (text) => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
        return [...new Uint8Array(digest)]
            .map((byte) => byte.toString(16).padStart(2, '0'))
            .join('')
    },
}

export const setup = createSetup(host)

const LEFT_OVER_MS = 2 * TOUCH_INTERVAL_MS
let tidied = false

async function removeLeftOverDevices(mailbox: Mailbox) {
    const token = deviceTokenNow()
    if (tidied || !token) return
    tidied = true
    const endpoint = { url: mailbox.url, token }
    const devices = await setup.context.mail.devices(endpoint)
    const leftOver = devices.filter(
        (device) =>
            !device.current &&
            device.name === SETUP_DEVICE.name &&
            device.platform === SETUP_DEVICE.platform &&
            Date.now() - device.lastSeenAt > LEFT_OVER_MS
    )
    await Promise.all(
        leftOver.map((device) => setup.context.mail.removeDevice(endpoint, device.id))
    )
}

setup.subscribe(() => {
    const { status } = setup.getState()
    if (status.kind === 'done') removeLeftOverDevices(status.mailbox).catch(() => undefined)
})

const SETUP_LOCK = 'fmail:v1:setup'
let queued = false
const queueListeners = new Set<() => void>()

function setQueued(next: boolean) {
    queued = next
    for (const listener of queueListeners) listener()
}

export const useQueued = () =>
    useSyncExternalStore(
        (listener) => {
            queueListeners.add(listener)
            return () => {
                queueListeners.delete(listener)
            }
        },
        () => queued
    )

async function oneTabAtATime(work: () => Promise<void>) {
    const ran = await navigator.locks.request(SETUP_LOCK, { ifAvailable: true }, async (lock) => {
        if (!lock) return false
        await work()
        return true
    })
    if (ran) return
    setQueued(true)
    await navigator.locks.request(SETUP_LOCK, async () => {
        setQueued(false)
        await work()
    })
}

export const runSetup = () => setup.run()

export function choose(patch: Partial<SetupChoices>) {
    updateChoices(patch)
    return setup.run()
}

export const useSetup = () => useSyncExternalStore(setup.subscribe, setup.getState)
