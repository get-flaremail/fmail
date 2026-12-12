import {
    type AddressCreate,
    type AddressPatch,
    type ApiErrorCode,
    addressListSchema,
    apiErrorCodeSchema,
    bodySchema,
    type CodeRequest,
    type CopyRequest,
    codeResultSchema,
    contactSchema,
    copyListSchema,
    type DeviceId,
    type DraftId,
    type DraftSave,
    deviceSchema,
    draftSavedSchema,
    draftSchema,
    draftSummaryListSchema,
    emptyTrashResultSchema,
    healthSchema,
    type LabelId,
    type LabelInput,
    type LabelPatch,
    labelIdSchema,
    labelListSchema,
    labelSchema,
    type MailboxPatch,
    type MessageId,
    mailboxSettingsSchema,
    meSchema,
    type NewPassword,
    type PasswordChange,
    type Platform,
    pairingClaimResultSchema,
    pairingInfoSchema,
    pairingStartSchema,
    passwordParamsSchema,
    recipientsSchema,
    type SendRequest,
    type SessionMode,
    sendResultSchema,
    sessionResultSchema,
    settingsSchema,
    statusSchema,
    type ThreadActionRequest,
    type ThreadId,
    threadDetailSchema,
    threadPageSchema,
    type UploadId,
    type UserCreate,
    type UserId,
    type UserPatch,
    upgradeSchema,
    userSchema,
    viewSchema,
    type WebhookId,
    type WebhookInput,
    type WebhookPatch,
    webhookDeliverySchema,
    webhookListSchema,
    webhookSchema,
} from '@flaremail/worker/contract'
import { HttpError, OfflineError } from '@flaremail/worker/setup/http'
import { usageText } from '@flaremail/worker/setup/usage'
import * as z from 'zod/mini'
import { demoMailbox } from '@/demo/mailbox.ts'
import { ON_OUR_HOST, place } from '@/hosted/accounts.ts'

export const threadListQuerySchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('view'),
        view: viewSchema,
        address: z.nullable(z.string()),
        unread: z.boolean(),
    }),
    z.object({ kind: z.literal('label'), label: labelIdSchema }),
    z.object({ kind: z.literal('search'), text: z.string() }),
])
export type ThreadListQuery = z.infer<typeof threadListQuerySchema>

export type MailErrorCode = ApiErrorCode | 'unknown' | 'worker_limit' | 'no_mailbox'

export class MailError extends HttpError {
    readonly code: MailErrorCode
    readonly recipients: readonly string[]

    constructor(input: {
        status: number
        code: MailErrorCode
        message: string
        retryAfterSeconds?: number
        recipients?: readonly string[]
    }) {
        super(input)
        this.name = 'MailError'
        this.code = input.code
        this.recipients = input.recipients ?? []
    }
}

export function isSignedOut(error: unknown) {
    return error instanceof MailError && error.status === 401
}

export function problemOf(error: Error) {
    if (error instanceof MailError || error instanceof OfflineError) return error.message
    return 'The mailbox gave an answer that this app cannot read. Reload the page to get the newest app.'
}

const failureSchema = z.object({
    error: z.object({
        code: z.string(),
        message: z.string(),
        recipients: z.optional(z.array(z.string())),
    }),
})

// Cloudflare's error when the account's Workers have used up the day's requests
const DAILY_LIMIT = '1027'

function failureFrom(input: { status: number; text: string; retryAfter: number }) {
    if (input.status === 429 && input.text.includes(DAILY_LIMIT)) {
        const { text } = usageText({ kind: 'workerLimit' }, new Date())
        return new MailError({ status: 429, code: 'worker_limit', message: text })
    }
    let body: unknown = null
    try {
        body = JSON.parse(input.text)
    } catch {
        // Cloudflare's own error pages are not JSON
    }
    const parsed = failureSchema.safeParse(body)
    const failure = parsed.success ? parsed.data.error : null
    const code = apiErrorCodeSchema.safeParse(failure?.code)
    return new MailError({
        status: input.status,
        code: code.success ? code.data : 'unknown',
        message: failure?.message ?? `The mailbox answered ${input.status}`,
        recipients: failure?.recipients ?? [],
        ...(input.retryAfter > 0 ? { retryAfterSeconds: input.retryAfter } : {}),
    })
}

async function failureOf(response: Response) {
    const text = await response.text().catch(() => '')
    const retryAfter = Number(response.headers.get('retry-after'))
    return failureFrom({ status: response.status, text, retryAfter })
}

function loads(image: string) {
    return new Promise<boolean>((resolve) => {
        const probe = new Image()
        probe.addEventListener('load', () => resolve(true))
        probe.addEventListener('error', () => resolve(false))
        probe.src = image
    })
}

// A page on another origin cannot read Cloudflare's own answers, as they have no CORS headers. So
// an address without a mailbox looks like a lost connection. The address still answers, but the
// mailbox's icon does not load there. Cloudflare serves the icon without the Worker.
async function failureWithoutAnswer(origin: string) {
    if (origin === '') return new OfflineError('The mailbox')
    const answers = await fetch(origin, { mode: 'no-cors' }).then(
        () => true,
        () => false
    )
    if (!answers || (await loads(`${origin}/favicon.svg`))) return new OfflineError('The mailbox')
    return new MailError({
        status: 404,
        code: 'no_mailbox',
        message: `There is no mailbox at ${new URL(origin).host}.`,
    })
}

export type Proof = { kind: 'cookie' } | { kind: 'token'; token: string } | { kind: 'none' }

export interface Where {
    origin: string
    proof: Proof
}

function headersOf(proof: Proof, body: unknown): Record<string, string> {
    return {
        ...(proof.kind === 'token' ? { authorization: `Bearer ${proof.token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    }
}

function requestsTo(where: Where) {
    // A file goes up with its progress, which fetch cannot report
    function upload(input: { id: UploadId; file: Blob; onProgress: (share: number) => void }) {
        return new Promise<void>((resolve, reject) => {
            const request = new XMLHttpRequest()
            request.open('PUT', `${where.origin}/v1/uploads/${input.id}`)
            for (const [name, value] of Object.entries(headersOf(where.proof, undefined))) {
                request.setRequestHeader(name, value)
            }
            request.setRequestHeader('content-type', input.file.type || 'application/octet-stream')
            request.upload.addEventListener('progress', (event) => {
                if (event.lengthComputable) input.onProgress(event.loaded / event.total)
            })
            request.addEventListener('load', () => {
                if (request.status === 201) {
                    resolve()
                    return
                }
                reject(
                    failureFrom({
                        status: request.status,
                        text: request.responseText,
                        retryAfter: 0,
                    })
                )
            })
            request.addEventListener('error', () => reject(new OfflineError('The mailbox')))
            request.send(input.file)
        })
    }

    async function call(method: string, path: string, body?: unknown) {
        let response: Response
        try {
            response = await fetch(`${where.origin}${path}`, {
                method,
                credentials: where.proof.kind === 'cookie' ? 'same-origin' : 'omit',
                headers: headersOf(where.proof, body),
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        } catch {
            throw await failureWithoutAnswer(where.origin)
        }
        if (!response.ok) throw await failureOf(response)
        return response
    }

    async function read<T>(schema: z.ZodMiniType<T>, method: string, path: string, body?: unknown) {
        const response = await call(method, path, body)
        return schema.parse(await response.json())
    }

    return { upload, call, read }
}

function threadsPath(query: ThreadListQuery, cursor: string | null) {
    const params = new URLSearchParams()
    if (cursor !== null) params.set('cursor', cursor)
    switch (query.kind) {
        case 'view':
            params.set('view', query.view)
            if (query.address !== null) params.set('address', query.address)
            if (query.unread) params.set('unread', '1')
            return `/v1/threads?${params}`
        case 'label':
            params.set('label', query.label)
            return `/v1/threads?${params}`
        case 'search':
            params.set('q', query.text)
            params.set('zone', Intl.DateTimeFormat().resolvedOptions().timeZone)
            return `/v1/search?${params}`
        default: {
            const exhaustive: never = query
            return exhaustive
        }
    }
}

const here: Where =
    place.kind === 'account'
        ? { origin: place.account.url, proof: { kind: 'token', token: place.account.token } }
        : { origin: '', proof: { kind: 'cookie' } }

const FILES_PATH = '/v1/files/'
const PROXY_PATH = '/v1/proxy'

export const mailImages = {
    files: () => `${here.origin || location.origin}${FILES_PATH}`,
    proxy: () => `${here.origin || location.origin}${PROXY_PATH}`,
    isFromWeb: (url: string) => url.startsWith(`${PROXY_PATH}?`),
}

// A token goes in a header, which an <img> cannot send, so a draft's images come through the page
export const imagesNeedToken = here.proof.kind === 'token'

export const signInLink = (code: string) =>
    here.origin
        ? `${location.origin}/pair#${new URL(here.origin).host}/${code}`
        : `${location.origin}/pair#${code}`

export const atMailbox = (path: string) => (path.startsWith('/') ? `${here.origin}${path}` : path)

export interface ThisDevice {
    name: string
    platform: Platform
}

export function connectTo(where: Where) {
    const { upload, call, read } = requestsTo(where)
    const mode: SessionMode = where.proof.kind === 'cookie' ? 'cookie' : 'token'
    return {
        me: () => read(meSchema, 'GET', '/v1/me'),
        health: () => read(healthSchema, 'GET', '/v1/health'),
        status: () => read(statusSchema, 'GET', '/v1/status'),
        threads: (query: ThreadListQuery, cursor: string | null) =>
            read(threadPageSchema, 'GET', threadsPath(query, cursor)),
        act: async (request: ThreadActionRequest) => {
            await call('POST', '/v1/threads/actions', request)
        },
        emptyTrash: () => read(emptyTrashResultSchema, 'POST', '/v1/trash/empty'),
        thread: (id: ThreadId) => read(threadDetailSchema, 'GET', `/v1/threads/${id}`),
        body: (id: MessageId) => read(bodySchema, 'GET', `/v1/messages/${id}/body`),
        original: async (id: MessageId) => {
            const response = await call('GET', `/v1/messages/${id}/raw`)
            return new Uint8Array(await response.arrayBuffer())
        },

        draftSummaries: async () =>
            (await read(draftSummaryListSchema, 'GET', '/v1/drafts/summaries')).drafts,
        draft: (id: DraftId) => read(draftSchema, 'GET', `/v1/drafts/${id}`),
        saveDraft: (id: DraftId, save: DraftSave) =>
            read(draftSavedSchema, 'PUT', `/v1/drafts/${id}`, save),
        deleteDraft: async (id: DraftId) => {
            await call('DELETE', `/v1/drafts/${id}`)
        },
        send: (request: SendRequest) => read(sendResultSchema, 'POST', '/v1/send', request),
        upload,
        uploadPath: (id: UploadId) => `${where.origin}/v1/uploads/${id}`,
        uploadImage: async (id: UploadId) => (await call('GET', `/v1/uploads/${id}`)).blob(),
        contacts: () => read(z.array(contactSchema), 'GET', '/v1/contacts'),
        refusedRecipients: async () =>
            (await read(recipientsSchema, 'GET', '/v1/recipients')).refused,
        settings: () => read(settingsSchema, 'GET', '/v1/settings'),
        saveAddress: (address: string, patch: AddressPatch) =>
            read(settingsSchema, 'PUT', `/v1/addresses/${encodeURIComponent(address)}`, patch),
        rename: async (name: string) => {
            await call('PATCH', '/v1/me', { name })
        },
        chooseUsername: async (username: string) => {
            await call('PATCH', '/v1/me', { username })
        },
        changePassword: async (change: PasswordChange) => {
            await call('PUT', '/v1/me/password', change)
        },

        labels: async () => (await read(labelListSchema, 'GET', '/v1/labels')).labels,
        createLabel: (label: LabelInput) => read(labelSchema, 'POST', '/v1/labels', label),
        updateLabel: (id: LabelId, patch: LabelPatch) =>
            read(labelSchema, 'PATCH', `/v1/labels/${id}`, patch),
        deleteLabel: async (id: LabelId) => {
            await call('DELETE', `/v1/labels/${id}`)
        },

        addAddress: async (request: AddressCreate) =>
            (await read(addressListSchema, 'POST', '/v1/addresses', request)).addresses,
        removeAddress: async (address: string) =>
            (
                await read(
                    addressListSchema,
                    'DELETE',
                    `/v1/addresses/${encodeURIComponent(address)}`
                )
            ).addresses,
        mailboxSettings: () => read(mailboxSettingsSchema, 'GET', '/v1/mailbox'),
        changeMailbox: (patch: MailboxPatch) =>
            read(mailboxSettingsSchema, 'PATCH', '/v1/mailbox', patch),
        upgrade: () => read(upgradeSchema, 'GET', '/v1/upgrade'),
        copies: async () => (await read(copyListSchema, 'GET', '/v1/copies')).copies,
        setCopy: async (key: string, request: CopyRequest) =>
            (await read(copyListSchema, 'PUT', `/v1/copies/${encodeURIComponent(key)}`, request))
                .copies,
        removeCopy: async (key: string) =>
            (await read(copyListSchema, 'DELETE', `/v1/copies/${encodeURIComponent(key)}`)).copies,

        devices: () => read(z.array(deviceSchema), 'GET', '/v1/devices'),
        removeDevice: async (id: DeviceId) => {
            await call('DELETE', `/v1/devices/${id}`)
        },
        people: () => read(z.array(userSchema), 'GET', '/v1/people'),
        addPerson: (person: UserCreate) => read(userSchema, 'POST', '/v1/people', person),
        changePerson: async (id: UserId, patch: UserPatch) => {
            await call('PATCH', `/v1/people/${id}`, patch)
        },
        removePerson: async (id: UserId) => {
            await call('DELETE', `/v1/people/${id}`)
        },
        resetPassword: async (id: UserId, password: NewPassword | null) => {
            await call('PUT', `/v1/people/${id}/password`, { password })
        },
        makeCode: (request: CodeRequest) => read(codeResultSchema, 'POST', '/v1/codes', request),

        webhooks: async () => (await read(webhookListSchema, 'GET', '/v1/webhooks')).webhooks,
        addWebhook: (input: WebhookInput) => read(webhookSchema, 'POST', '/v1/webhooks', input),
        changeWebhook: (id: WebhookId, patch: WebhookPatch) =>
            read(webhookSchema, 'PATCH', `/v1/webhooks/${id}`, patch),
        removeWebhook: async (id: WebhookId) => {
            await call('DELETE', `/v1/webhooks/${id}`)
        },
        testWebhook: (id: WebhookId) =>
            read(webhookDeliverySchema, 'POST', `/v1/webhooks/${id}/test`),

        signInWithCode: (code: string, device: ThisDevice) =>
            read(sessionResultSchema, 'POST', '/v1/session', { code, ...device, mode }),
        passwordParams: (username: string) =>
            read(passwordParamsSchema, 'POST', '/v1/login/params', { username }),
        logIn: (input: { username: string; key: string; device: ThisDevice }) =>
            read(sessionResultSchema, 'POST', '/v1/login', {
                username: input.username,
                key: input.key,
                ...input.device,
                mode,
            }),
        signOut: async () => {
            await call('DELETE', '/v1/session')
        },
        startPairing: (device: ThisDevice) =>
            read(pairingStartSchema, 'POST', '/v1/pairings', device),
        claimPairing: (secret: string) =>
            read(pairingClaimResultSchema, 'POST', '/v1/pairings/claim', { secret, mode }),
        pairing: (code: string) =>
            read(pairingInfoSchema, 'GET', `/v1/pairings/${encodeURIComponent(code)}`),
        approvePairing: async (code: string) => {
            await call('POST', `/v1/pairings/${encodeURIComponent(code)}/approve`)
        },
    }
}

export type Mailbox = ReturnType<typeof connectTo>

export const mailbox: Mailbox = ON_OUR_HOST && place.kind === 'demo' ? demoMailbox : connectTo(here)
