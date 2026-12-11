import { type Context, Hono, type Next } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type * as z from 'zod/mini'
import {
    APP_ID,
    type ApiErrorCode,
    addressCreateSchema,
    type addressListSchema,
    addressPatchSchema,
    type apiErrorSchema,
    baseAddress,
    codeRequestSchema,
    type codeResultSchema,
    type copyListSchema,
    copyRequestSchema,
    devicePatchSchema,
    draftIdSchema,
    type draftListSchema,
    type draftSavedSchema,
    draftSaveSchema,
    type draftSummaryListSchema,
    type EnrollRequest,
    type emptyTrashResultSchema,
    enrollRequestSchema,
    type enrollResultSchema,
    type eraseFilesResultSchema,
    labelIdSchema,
    labelInputSchema,
    type labelListSchema,
    labelPatchSchema,
    loginRequestSchema,
    MAX_DRAFTS,
    MAX_LABELS,
    MAX_MESSAGE_BYTES,
    MAX_WEBHOOKS,
    mailboxPatchSchema,
    type mailboxSettingsSchema,
    mePatchSchema,
    messageIdSchema,
    type pairingClaimResultSchema,
    pairingClaimSchema,
    pairingRequestSchema,
    type pairingStartSchema,
    passwordChangeSchema,
    passwordParamsRequestSchema,
    type passwordParamsSchema,
    passwordResetSchema,
    type recipientsSchema,
    type SessionMode,
    type Settings,
    SIGNATURE_LINE,
    sendRequestSchema,
    sessionRequestSchema,
    type sessionResultSchema,
    settingsSchema,
    type statusSchema,
    threadActionRequestSchema,
    threadIdSchema,
    type upgradeSchema,
    uploadIdSchema,
    type uploadResultSchema,
    userCreateSchema,
    userIdSchema,
    userPatchSchema,
    viewSchema,
    WORKER_VERSION,
    webhookIdSchema,
    webhookInputSchema,
    type webhookListSchema,
    webhookPatchSchema,
} from '../shared/contract.ts'
import { isTimeZone } from '../shared/search.ts'
import {
    addAddresses,
    isListed,
    LISTED,
    listedAddresses,
    mailboxDomains,
    readMailbox,
    removeAddress,
    UNLISTED,
    unlisted,
    writeMailbox,
} from './addresses.ts'
import {
    approvePairing,
    claimPairing,
    createLink,
    pairingInfo,
    redeemLink,
    startPairing,
} from './codes.ts'
import { refusedCopies } from './copies.ts'
import { addToCounter, readCounter, SCHEMA_VERSION } from './db.ts'
import {
    addDevice,
    enroll,
    listDevices,
    removeDevice,
    touchDevice,
    updateDevice,
} from './devices.ts'
import {
    canOpenUpload,
    countDrafts,
    type DraftChange,
    deleteDraft,
    getDraft,
    listDraftSummaries,
    listDrafts,
    saveDraft,
} from './drafts.ts'
import {
    createLabel,
    deleteLabel,
    type LabelChange,
    listLabels,
    ownsLabel,
    unreadByLabel,
    updateLabel,
} from './labels.ts'
import { checkPassword, passwordParams, storedPassword } from './passwords.ts'
import {
    createUser,
    deleteUser,
    firstOwner,
    hasAddress,
    inScope,
    listUsers,
    me,
    renameUser,
    type Scope,
    setPassword,
    setUsername,
    signInOf,
    signOutPerson,
    type UserChange,
    updateUser,
    userExists,
    type Viewer,
    viewerOf,
} from './people.ts'
import { sendMail } from './send.ts'
import { deviceToken } from './signing.ts'
import { emptyTrash, eraseFiles, storageOverview } from './storage.ts'
import {
    applyThreadAction,
    type ListSource,
    listContacts,
    listThreads,
    messageBody,
    searchThreads,
    threadDetail,
    visibleMessage,
} from './threads.ts'
import { upgradeAvailable } from './upgrade.ts'
import {
    createWebhook,
    deleteWebhook,
    listWebhooks,
    testWebhook,
    updateWebhook,
} from './webhooks.ts'
import { placeWelcome, welcomeIsDue } from './welcome.ts'

export const DEVICE_HEADER = 'x-mail-device'
export const ENROLL_HEADER = 'x-mail-enroll'

export const SESSION_COOKIE = '__Host-fmail-session'
const SESSION_SECONDS = 400 * 24 * 60 * 60

export function sessionCookie(token: string, maxAge = SESSION_SECONDS) {
    return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`
}

export interface ApiDeps {
    storage: DurableObjectStorage
    env: Env
    settings: { read: () => Settings; write: (settings: Settings) => void }
    wake: () => Promise<void>
}

type ApiContext = Context<{ Variables: { viewer: Viewer } }>

export function failure(
    c: Context,
    status: ContentfulStatusCode,
    code: ApiErrorCode,
    message: string
) {
    const body: z.input<typeof apiErrorSchema> = { error: { code, message } }
    return c.json(body, status)
}

async function jsonBody(c: Context): Promise<unknown> {
    try {
        return await c.req.json()
    } catch {
        return undefined
    }
}

function invalid(c: Context, error: { issues: readonly { message: string }[] }) {
    return failure(c, 400, 'invalid_request', error.issues.map((issue) => issue.message).join('; '))
}

function fromOwnPage(c: Context, mode: SessionMode) {
    return mode === 'token' || c.req.header('sec-fetch-site') === 'same-origin'
}

function refuseMember(c: ApiContext) {
    return c.get('viewer').role === 'owner'
        ? null
        : failure(c, 403, 'forbidden', 'Only an owner of the mailbox can do this')
}

export async function ownersOnly(c: ApiContext, next: Next) {
    const refused = refuseMember(c)
    if (refused) return refused
    await next()
}

function draftChanged(c: Context, change: DraftChange) {
    switch (change.kind) {
        case 'saved': {
            const saved: z.input<typeof draftSavedSchema> = {
                rev: change.rev,
                updatedAt: change.updatedAt,
            }
            return c.json(saved)
        }
        case 'changed':
            return failure(c, 409, 'draft_changed', 'This draft changed on another device')
        case 'not_found':
            return failure(c, 404, 'not_found', 'This draft no longer exists')
        case 'forbidden':
            return failure(c, 403, 'forbidden', 'You cannot send from this address')
        case 'not_author':
            return failure(
                c,
                403,
                'forbidden',
                'Only the person who started this draft can change who sees it'
            )
        case 'too_large':
            return failure(c, 413, 'payload_too_large', 'A draft can hold about 1.9 MB of text')
        case 'too_many':
            return failure(c, 409, 'too_many_drafts', `A person can have ${MAX_DRAFTS} drafts`)
        default: {
            const exhaustive: never = change
            return exhaustive
        }
    }
}

function labelChanged(c: Context, change: LabelChange, status: 200 | 201) {
    switch (change.kind) {
        case 'changed':
            return c.json(change.label, status)
        case 'not_found':
            return failure(c, 404, 'not_found', 'This label no longer exists')
        case 'name_taken':
            return failure(c, 409, 'label_exists', 'You already have a label with this name')
        case 'too_many':
            return failure(c, 409, 'too_many_labels', `A person can have ${MAX_LABELS} labels`)
        default: {
            const exhaustive: never = change
            return exhaustive
        }
    }
}

function userChanged(c: Context, change: UserChange) {
    switch (change) {
        case 'changed':
            return c.body(null, 204)
        case 'not_found':
            return failure(c, 404, 'not_found', 'No such person')
        case 'last_owner':
            return failure(c, 409, 'invalid_request', 'The mailbox needs at least one owner')
        case 'username_taken':
            return usernameTaken(c)
        default: {
            const exhaustive: never = change
            return exhaustive
        }
    }
}

function usernameTaken(c: Context) {
    return failure(c, 409, 'username_taken', 'Another person has this username')
}

function waitAfterWrongPasswords(c: Context, seconds: number) {
    c.header('retry-after', String(seconds))
    return failure(c, 429, 'login_wait', 'Too many wrong passwords. Try again later.')
}

function addressOf(c: Context) {
    return c.req.header('cf-connecting-ip') ?? 'unknown'
}

function pick(record: Record<string, string>, addresses: readonly string[], keep: boolean) {
    return Object.fromEntries(
        Object.entries(record).filter(
            ([address]) => addresses.includes(baseAddress(address)) === keep
        )
    )
}

function settingsFor(settings: Settings, scope: Scope): Settings {
    if (scope.kind === 'all') return settings
    return {
        signatures: pick(settings.signatures, scope.addresses, true),
        names: pick(settings.names, scope.addresses, true),
        forwardCopies: {},
        replacedRules: {},
        addresses: settings.addresses.filter((address) =>
            scope.addresses.includes(baseAddress(address))
        ),
    }
}

function mergeSettings(current: Settings, incoming: Settings, scope: Scope): Settings {
    if (scope.kind === 'all') return incoming
    return {
        ...current,
        signatures: {
            ...pick(current.signatures, scope.addresses, false),
            ...pick(incoming.signatures, scope.addresses, true),
        },
        names: {
            ...pick(current.names, scope.addresses, false),
            ...pick(incoming.names, scope.addresses, true),
        },
    }
}

export function createApi(deps: ApiDeps) {
    const { storage, env } = deps
    const { sql } = storage
    const app = new Hono<{ Variables: { viewer: Viewer } }>().basePath('/v1')
    const owners = new Hono<{ Variables: { viewer: Viewer } }>()

    app.onError((error, c) => {
        console.error({ event: 'api_error', path: c.req.path, error: String(error) })
        return failure(c, 500, 'internal', 'The mail Worker failed to handle this request')
    })
    app.notFound((c) => failure(c, 404, 'not_found', 'No such endpoint'))

    async function startSession(
        c: Context,
        input: { userId: string; device: EnrollRequest; mode: SessionMode }
    ): Promise<z.input<typeof sessionResultSchema>> {
        const { userId, device, mode } = input
        const deviceId = addDevice(sql, { userId, device, now: Date.now() })
        const token = await deviceToken(env.SIGNING_KEY, deviceId)
        if (mode === 'token') return { deviceId, userId, token }
        const previous = c.req.header(DEVICE_HEADER)
        const replaced = previous ? viewerOf(sql, previous) : null
        if (previous && replaced) removeDevice(sql, replaced, previous)
        c.header('set-cookie', sessionCookie(token))
        return { deviceId, userId }
    }

    app.post('/devices', async (c) => {
        const secretHash = c.req.header(ENROLL_HEADER)
        if (!secretHash)
            return failure(c, 401, 'enrollment_invalid', 'The enrollment secret is missing')
        const request = enrollRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const deviceId = enroll(sql, {
            secretHash,
            ownerId: firstOwner(sql),
            device: request.data,
            now: Date.now(),
        })
        if (deviceId === null)
            return failure(c, 401, 'enrollment_invalid', 'This enrollment secret was already used')
        const result: z.input<typeof enrollResultSchema> = {
            deviceId,
            token: await deviceToken(env.SIGNING_KEY, deviceId),
        }
        return c.json(result, 201)
    })

    app.post('/session', async (c) => {
        const request = sessionRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const { code, name, platform, mode } = request.data
        if (!fromOwnPage(c, mode))
            return failure(c, 403, 'forbidden', 'This request did not come from the mail app')
        const userId = await redeemLink(sql, code, Date.now())
        if (userId === null)
            return failure(c, 401, 'code_invalid', 'This link has expired or was used already')
        return c.json(await startSession(c, { userId, device: { name, platform }, mode }), 201)
    })

    app.post('/login/params', async (c) => {
        const request = passwordParamsRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const params: z.input<typeof passwordParamsSchema> = await passwordParams(sql, {
            secret: env.SIGNING_KEY,
            username: request.data.username,
        })
        return c.json(params)
    })

    app.post('/login', async (c) => {
        const request = loginRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const { username, key, name, platform, mode } = request.data
        if (!fromOwnPage(c, mode))
            return failure(c, 403, 'forbidden', 'This request did not come from the mail app')
        const checked = await checkPassword(sql, {
            username,
            key,
            address: addressOf(c),
            now: Date.now(),
        })
        switch (checked.kind) {
            case 'wait':
                return waitAfterWrongPasswords(c, checked.seconds)
            case 'wrong':
                return failure(c, 401, 'login_invalid', 'The username or password is not right')
            case 'right':
                return c.json(
                    await startSession(c, {
                        userId: checked.userId,
                        device: { name, platform },
                        mode,
                    }),
                    201
                )
            default: {
                const exhaustive: never = checked
                return exhaustive
            }
        }
    })

    app.post('/pairings', async (c) => {
        const request = pairingRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const started = await startPairing(sql, request.data, Date.now())
        if (started === null) {
            return failure(
                c,
                429,
                'too_many_pairings',
                'Too many sign-ins are waiting. Try again in a few minutes.'
            )
        }
        const result: z.input<typeof pairingStartSchema> = started
        return c.json(result, 201)
    })

    app.post('/pairings/claim', async (c) => {
        const request = pairingClaimSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const { secret, mode } = request.data
        if (!fromOwnPage(c, mode))
            return failure(c, 403, 'forbidden', 'This request did not come from the mail app')
        const claim = await claimPairing(sql, secret, Date.now())
        if (claim === null)
            return failure(c, 404, 'code_invalid', 'This code has expired. Show a new one.')
        if (claim.kind === 'waiting') {
            const waiting: z.input<typeof pairingClaimResultSchema> = claim
            return c.json(waiting, 202)
        }
        const device = enrollRequestSchema.safeParse({ name: claim.name, platform: claim.platform })
        if (!device.success) return invalid(c, device.error)
        const approved: z.input<typeof pairingClaimResultSchema> = {
            kind: 'approved',
            session: await startSession(c, { userId: claim.userId, device: device.data, mode }),
        }
        return c.json(approved, 201)
    })

    app.use('*', async (c: ApiContext, next) => {
        const deviceId = c.req.header(DEVICE_HEADER)
        const viewer =
            deviceId && touchDevice(sql, deviceId, Date.now()) ? viewerOf(sql, deviceId) : null
        if (!viewer) return failure(c, 401, 'device_revoked', 'This device was signed out')
        c.set('viewer', viewer)
        await next()
    })

    app.get('/me', (c: ApiContext) => c.json(me(sql, c.get('viewer'))))

    app.patch('/me', async (c: ApiContext) => {
        const patch = mePatchSchema.safeParse(await jsonBody(c))
        if (!patch.success) return invalid(c, patch.error)
        const { userId } = c.get('viewer')
        const { name, username } = patch.data
        if (username !== undefined) {
            const refused = refuseMember(c)
            if (refused) return refused
            if (!setUsername(sql, userId, username)) return usernameTaken(c)
        }
        if (name !== undefined) renameUser(sql, userId, name)
        return c.body(null, 204)
    })

    app.put('/me/password', async (c: ApiContext) => {
        const request = passwordChangeSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const { userId } = c.get('viewer')
        const { username, hasPassword } = signInOf(sql, userId)
        if (!username) return failure(c, 409, 'invalid_request', 'Choose a username first')
        const { current } = request.data
        if (hasPassword) {
            const checked = current
                ? await checkPassword(sql, {
                      username,
                      key: current,
                      address: addressOf(c),
                      now: Date.now(),
                  })
                : null
            if (checked?.kind === 'wait') return waitAfterWrongPasswords(c, checked.seconds)
            if (checked?.kind !== 'right' || checked.userId !== userId) {
                return failure(c, 403, 'password_invalid', 'The current password is not right')
            }
        }
        setPassword(sql, userId, await storedPassword(request.data.password))
        return c.body(null, 204)
    })

    app.delete('/session', (c: ApiContext) => {
        const viewer = c.get('viewer')
        removeDevice(sql, viewer, viewer.deviceId)
        c.header('set-cookie', sessionCookie('', 0))
        return c.body(null, 204)
    })

    app.get('/status', (c: ApiContext) => {
        const scoped = inScope(c.get('viewer').scope)
        const status: z.input<typeof statusSchema> = {
            app: APP_ID,
            version: WORKER_VERSION,
            schema: SCHEMA_VERSION,
            storage: { r2Bytes: readCounter(sql, 'r2_bytes'), dbBytes: sql.databaseSize },
            inboxUnread: sql
                .exec<{ count: number }>(
                    `SELECT COUNT(*) AS count FROM threads
                     WHERE mailbox = 'inbox' AND unread_count > 0 AND ${LISTED} AND ${scoped.clause}`,
                    ...scoped.args
                )
                .one().count,
            otherUnread: sql
                .exec<{ count: number }>(
                    `SELECT COUNT(*) AS count FROM threads
                     WHERE mailbox = 'inbox' AND unread_count > 0 AND ${UNLISTED} AND ${scoped.clause}`,
                    ...scoped.args
                )
                .one().count,
            unreadByAddress: Object.fromEntries(
                sql
                    .exec<{ own_address: string; count: number }>(
                        `SELECT own_address, COUNT(*) AS count FROM threads
                         WHERE mailbox = 'inbox' AND unread_count > 0 AND ${LISTED} AND ${scoped.clause}
                         GROUP BY own_address`,
                        ...scoped.args
                    )
                    .toArray()
                    .map((row) => [row.own_address, row.count])
            ),
            changes: readCounter(sql, 'changes'),
            unreadByLabel: unreadByLabel(sql, c.get('viewer')),
            drafts: countDrafts(sql, c.get('viewer')),
            draftChanges: readCounter(sql, 'draft_changes'),
        }
        return c.json(status)
    })

    app.get('/threads', (c: ApiContext) => {
        const viewer = c.get('viewer')
        const label = c.req.query('label')
        let source: ListSource
        if (label === undefined) {
            const view = viewSchema.safeParse(c.req.query('view') ?? 'inbox')
            if (!view.success) return invalid(c, view.error)
            source = { kind: 'view', view: view.data }
        } else {
            const id = labelIdSchema.safeParse(label)
            if (!(id.success && ownsLabel(sql, viewer.userId, Number(id.data))))
                return failure(c, 404, 'not_found', 'This label no longer exists')
            source = { kind: 'label', label: Number(id.data) }
        }
        return c.json(
            listThreads(sql, {
                source,
                address: c.req.query('address'),
                unread: c.req.query('unread') === '1',
                cursor: c.req.query('cursor'),
                reader: viewer,
            })
        )
    })

    app.post('/threads/actions', async (c: ApiContext) => {
        const request = threadActionRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const viewer = c.get('viewer')
        if ('label' in request.data && !ownsLabel(sql, viewer.userId, Number(request.data.label)))
            return failure(c, 404, 'not_found', 'This label no longer exists')
        storage.transactionSync(() =>
            applyThreadAction(sql, { request: request.data, now: Date.now(), scope: viewer.scope })
        )
        if (request.data.action === 'delete') await deps.wake()
        return c.body(null, 204)
    })

    app.get('/labels', (c: ApiContext) => {
        const labels: z.input<typeof labelListSchema> = {
            labels: listLabels(sql, c.get('viewer').userId),
        }
        return c.json(labels)
    })

    app.post('/labels', async (c: ApiContext) => {
        const input = labelInputSchema.safeParse(await jsonBody(c))
        if (!input.success) return invalid(c, input.error)
        const userId = c.get('viewer').userId
        const change = storage.transactionSync(() =>
            createLabel(sql, { userId, label: input.data, now: Date.now() })
        )
        return labelChanged(c, change, 201)
    })

    app.patch('/labels/:id', async (c: ApiContext) => {
        const id = labelIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return failure(c, 404, 'not_found', 'This label no longer exists')
        const patch = labelPatchSchema.safeParse(await jsonBody(c))
        if (!patch.success) return invalid(c, patch.error)
        const userId = c.get('viewer').userId
        const change = storage.transactionSync(() =>
            updateLabel(sql, { userId, labelId: Number(id.data), patch: patch.data })
        )
        return labelChanged(c, change, 200)
    })

    app.delete('/labels/:id', (c: ApiContext) => {
        const id = labelIdSchema.safeParse(c.req.param('id') ?? '')
        const userId = c.get('viewer').userId
        const deleted =
            id.success &&
            storage.transactionSync(() => deleteLabel(sql, { userId, labelId: Number(id.data) }))
        return deleted
            ? c.body(null, 204)
            : failure(c, 404, 'not_found', 'This label no longer exists')
    })

    owners.get('/storage', (c: ApiContext) => c.json(storageOverview(sql)))

    app.post('/trash/empty', async (c: ApiContext) => {
        const result: z.input<typeof emptyTrashResultSchema> = {
            threads: emptyTrash(storage, c.get('viewer').scope),
        }
        await deps.wake()
        return c.json(result)
    })

    owners.post('/storage/erase', async (c: ApiContext) => {
        const result: z.input<typeof eraseFilesResultSchema> = await eraseFiles(
            sql,
            env.BLOBS,
            Date.now
        )
        return c.json(result)
    })

    app.get('/threads/:id', async (c: ApiContext) => {
        const id = threadIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return invalid(c, id.error)
        const detail = await threadDetail(sql, {
            signingKey: env.SIGNING_KEY,
            threadId: Number(id.data),
            now: Date.now(),
            reader: c.get('viewer'),
        })
        return detail
            ? c.json(detail)
            : failure(c, 404, 'not_found', 'This conversation no longer exists')
    })

    app.get('/messages/:id/body', async (c: ApiContext) => {
        const id = messageIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return invalid(c, id.error)
        const body = await messageBody(sql, {
            blobs: env.BLOBS,
            messageId: Number(id.data),
            scope: c.get('viewer').scope,
        })
        return body ? c.json(body) : failure(c, 404, 'not_found', 'This message no longer exists')
    })

    app.get('/messages/:id/raw', async (c: ApiContext) => {
        const id = messageIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return invalid(c, id.error)
        const row = visibleMessage(sql, Number(id.data), c.get('viewer').scope)
        const object = row?.raw_key ? await env.BLOBS.get(row.raw_key) : null
        if (!object)
            return failure(c, 404, 'not_found', 'The original of this message is not stored')
        return new Response(object.body, {
            headers: { 'content-type': 'message/rfc822', 'content-length': String(object.size) },
        })
    })

    app.put('/uploads/:id', async (c: ApiContext) => {
        const id = uploadIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return invalid(c, id.error)
        const length = Number(c.req.header('content-length'))
        const body = c.req.raw.body
        if (!body || !Number.isSafeInteger(length) || length <= 0) {
            return failure(c, 411, 'invalid_request', 'The upload needs a Content-Length')
        }
        if (length > MAX_MESSAGE_BYTES)
            return failure(c, 413, 'payload_too_large', 'Files can be at most 25 MB')
        const viewer = c.get('viewer')
        const [uploader] = sql
            .exec<{ user_id: string | null }>('SELECT user_id FROM uploads WHERE id = ?', id.data)
            .toArray()
        if (uploader && uploader.user_id !== viewer.userId) {
            return failure(c, 403, 'forbidden', 'Another person uploaded this file')
        }
        const { readable, writable } = new FixedLengthStream(length)
        await Promise.all([
            body.pipeTo(writable),
            env.BLOBS.put(`upload/${id.data}`, readable, {
                httpMetadata: {
                    contentType: c.req.header('content-type') ?? 'application/octet-stream',
                },
            }),
        ])
        storage.transactionSync(() => {
            const [previous] = sql
                .exec<{ size: number }>('SELECT size FROM uploads WHERE id = ?', id.data)
                .toArray()
            sql.exec(
                'INSERT OR REPLACE INTO uploads (id, size, created_at, user_id) VALUES (?, ?, ?, ?)',
                id.data,
                length,
                Date.now(),
                viewer.userId
            )
            addToCounter(sql, 'r2_bytes', length - (previous?.size ?? 0))
        })
        const result: z.input<typeof uploadResultSchema> = { id: id.data, size: length }
        return c.json(result, 201)
    })

    app.get('/uploads/:id', async (c: ApiContext) => {
        const id = uploadIdSchema.safeParse(c.req.param('id') ?? '')
        const object =
            id.success && canOpenUpload(sql, c.get('viewer'), id.data)
                ? await env.BLOBS.get(`upload/${id.data}`)
                : null
        if (!object) return failure(c, 404, 'not_found', 'This file no longer exists')
        const headers = new Headers({
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; sandbox",
            'cache-control': 'private, max-age=86400',
        })
        object.writeHttpMetadata(headers)
        return new Response(object.body, { headers })
    })

    app.get('/drafts', (c: ApiContext) => {
        const result: z.input<typeof draftListSchema> = {
            drafts: listDrafts(sql, c.get('viewer')),
        }
        return c.json(result)
    })

    // before /drafts/:id, which would take it as an id
    app.get('/drafts/summaries', (c: ApiContext) => {
        const result: z.input<typeof draftSummaryListSchema> = {
            drafts: listDraftSummaries(sql, c.get('viewer')),
        }
        return c.json(result)
    })

    app.get('/drafts/:id', (c: ApiContext) => {
        const id = draftIdSchema.safeParse(c.req.param('id') ?? '')
        const draft = id.success ? getDraft(sql, c.get('viewer'), id.data) : null
        return draft
            ? c.json(draft)
            : failure(c, 404, 'not_found', 'This draft was sent or deleted')
    })

    app.put('/drafts/:id', async (c: ApiContext) => {
        const id = draftIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return failure(c, 404, 'not_found', 'This draft no longer exists')
        const save = draftSaveSchema.safeParse(await jsonBody(c))
        if (!save.success) return invalid(c, save.error)
        const viewer = c.get('viewer')
        const change = storage.transactionSync(() =>
            saveDraft(sql, { viewer, id: id.data, save: save.data, now: Date.now() })
        )
        return draftChanged(c, change)
    })

    app.delete('/drafts/:id', (c: ApiContext) => {
        const id = draftIdSchema.safeParse(c.req.param('id') ?? '')
        return id.success && deleteDraft(sql, c.get('viewer'), id.data)
            ? c.body(null, 204)
            : failure(c, 404, 'not_found', 'This draft was sent or deleted')
    })

    app.get('/recipients', (c: ApiContext) => {
        const scoped = inScope(c.get('viewer').scope, 'recipient_checks.own_address')
        const result: z.input<typeof recipientsSchema> = {
            refused: sql
                .exec<{ address: string }>(
                    `SELECT DISTINCT address FROM recipient_checks
                     WHERE state = 'refused' AND ${scoped.clause} ORDER BY address`,
                    ...scoped.args
                )
                .toArray()
                .map((row) => row.address),
        }
        return c.json(result)
    })

    app.get('/search', (c: ApiContext) => {
        const zone = c.req.query('zone') ?? ''
        return c.json(
            searchThreads(sql, {
                query: c.req.query('q') ?? '',
                zone: isTimeZone(zone) ? zone : 'UTC',
                cursor: c.req.query('cursor'),
                reader: c.get('viewer'),
            })
        )
    })

    app.post('/send', async (c: ApiContext) => {
        const request = sendRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const viewer = c.get('viewer')
        const outcome = await sendMail(
            {
                storage,
                blobs: env.BLOBS,
                email: env.EMAIL,
                signingKey: env.SIGNING_KEY,
                wake: deps.wake,
            },
            { request: request.data, now: Date.now(), sender: viewer }
        )
        if (outcome.kind === 'sent') {
            deleteDraft(sql, viewer, request.data.idempotencyKey)
            return c.json(outcome.result, 201)
        }
        const { code, message, cloudflareCode, recipients } = outcome
        const body: z.input<typeof apiErrorSchema> = {
            error: {
                code,
                message,
                ...(cloudflareCode === undefined ? {} : { cloudflareCode }),
                ...(recipients === undefined ? {} : { recipients }),
            },
        }
        return c.json(body, outcome.status)
    })

    app.get('/contacts', (c: ApiContext) => c.json(listContacts(sql, c.get('viewer').scope)))

    app.get('/devices', (c: ApiContext) => c.json(listDevices(sql, c.get('viewer'))))

    app.patch('/devices/current', async (c: ApiContext) => {
        const patch = devicePatchSchema.safeParse(await jsonBody(c))
        if (!patch.success) return invalid(c, patch.error)
        updateDevice(sql, c.get('viewer').deviceId, patch.data)
        return c.body(null, 204)
    })

    app.delete('/devices/:id', (c: ApiContext) => {
        const removed = removeDevice(sql, c.get('viewer'), c.req.param('id') ?? '')
        return removed ? c.body(null, 204) : failure(c, 404, 'not_found', 'No such device')
    })

    app.get('/settings', (c: ApiContext) =>
        c.json(settingsFor(deps.settings.read(), c.get('viewer').scope))
    )

    app.put('/settings', async (c: ApiContext) => {
        const settings = settingsSchema.safeParse(await jsonBody(c))
        if (!settings.success) return invalid(c, settings.error)
        const { scope } = c.get('viewer')
        const current = deps.settings.read()
        const merged = mergeSettings(current, settings.data, scope)
        if (scope.kind === 'all') {
            const before = new Set(current.addresses.map(baseAddress))
            const added = settings.data.addresses.filter(
                (address) => !before.has(baseAddress(address))
            )
            addAddresses(sql, added, Date.now())
        }
        deps.settings.write(merged)
        return c.json(settingsFor(merged, scope))
    })

    function unknownAddresses(c: ApiContext, addresses: readonly string[]) {
        const unknown = unlisted(sql, addresses)
        return unknown.length === 0
            ? null
            : failure(c, 400, 'address_unknown', `The mailbox does not have ${unknown.join(', ')}`)
    }

    function mailboxSettings(): z.input<typeof mailboxSettingsSchema> {
        return { domains: mailboxDomains(sql), otherMail: readMailbox(sql).otherMail }
    }

    function addressList(): z.input<typeof addressListSchema> {
        return { addresses: listedAddresses(sql) }
    }

    owners.get('/mailbox', (c: ApiContext) => c.json(mailboxSettings()))

    owners.get('/upgrade', async (c: ApiContext) => {
        const body: z.input<typeof upgradeSchema> = {
            available: await upgradeAvailable(sql, env, Date.now()),
        }
        return c.json(body)
    })

    owners.patch('/mailbox', async (c: ApiContext) => {
        const patch = mailboxPatchSchema.safeParse(await jsonBody(c))
        if (!patch.success) return invalid(c, patch.error)
        const current = readMailbox(sql)
        writeMailbox(sql, {
            domains: patch.data.domains ?? current.domains,
            otherMail: patch.data.otherMail ?? current.otherMail,
        })
        return c.json(mailboxSettings())
    })

    owners.post('/addresses', async (c: ApiContext) => {
        const request = addressCreateSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const address = baseAddress(request.data.address)
        const domain = address.slice(address.lastIndexOf('@') + 1)
        const domains = mailboxDomains(sql)
        if (domains.length > 0 && !domains.includes(domain)) {
            return failure(c, 400, 'domain_unknown', `${domain} does not send its mail here`)
        }
        const first = welcomeIsDue(sql)
        const isNew = !isListed(sql, address)
        const now = Date.now()
        addAddresses(sql, [address], now)
        const settings = deps.settings.read()
        if (isNew && !settings.signatures[address]) {
            deps.settings.write({
                ...settings,
                signatures: { ...settings.signatures, [address]: SIGNATURE_LINE },
            })
        }
        if (first) {
            await placeWelcome({ storage, blobs: env.BLOBS, wake: deps.wake, address, now })
        }
        return c.json(addressList(), 201)
    })

    owners.delete('/addresses/:address', (c: ApiContext) => {
        const address = baseAddress(c.req.param('address') ?? '')
        const removed = storage.transactionSync(() => removeAddress(sql, address))
        if (removed === 0) return failure(c, 404, 'not_found', 'The mailbox does not have it')
        const settings = deps.settings.read()
        deps.settings.write({
            ...settings,
            names: pick(settings.names, [address], false),
            signatures: pick(settings.signatures, [address], false),
            forwardCopies: pick(settings.forwardCopies, [address], false),
        })
        return c.json(addressList())
    })

    function copyKey(key: string) {
        if (!key.startsWith('*@')) return isListed(sql, key) ? baseAddress(key) : null
        const domain = key.slice(2).trim().toLowerCase()
        return mailboxDomains(sql).includes(domain) ? `*@${domain}` : null
    }

    function copyList(): z.input<typeof copyListSchema> {
        const refused = refusedCopies(sql)
        const copies = Object.entries(deps.settings.read().forwardCopies)
            .map(([key, to]) => ({ key, to, refused: refused.has(to) }))
            .toSorted((a, b) => a.key.localeCompare(b.key))
        return { copies }
    }

    owners.get('/copies', (c: ApiContext) => c.json(copyList()))

    owners.put('/copies/:key', async (c: ApiContext) => {
        const key = copyKey(c.req.param('key') ?? '')
        if (!key) {
            return failure(c, 404, 'not_found', 'The mailbox does not have this address or domain')
        }
        const request = copyRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const { to } = request.data
        if (mailboxDomains(sql).includes(to.slice(to.lastIndexOf('@') + 1))) {
            return failure(
                c,
                400,
                'invalid_request',
                'A copy goes to an address outside the mailbox'
            )
        }
        const settings = deps.settings.read()
        deps.settings.write({
            ...settings,
            forwardCopies: { ...settings.forwardCopies, [key]: to },
        })
        return c.json(copyList())
    })

    owners.delete('/copies/:key', (c: ApiContext) => {
        const param = c.req.param('key') ?? ''
        const key = param.startsWith('*@') ? param.trim().toLowerCase() : baseAddress(param)
        const settings = deps.settings.read()
        if (!(key in settings.forwardCopies)) {
            return failure(c, 404, 'not_found', 'No copy goes out for this address or domain')
        }
        const { [key]: _removed, ...others } = settings.forwardCopies
        deps.settings.write({ ...settings, forwardCopies: others })
        return c.json(copyList())
    })

    app.put('/addresses/:address', async (c: ApiContext) => {
        const address = baseAddress(c.req.param('address') ?? '')
        const { scope } = c.get('viewer')
        if (!(isListed(sql, address) && hasAddress(scope, address))) {
            return failure(c, 404, 'not_found', 'You do not have this address')
        }
        const patch = addressPatchSchema.safeParse(await jsonBody(c))
        if (!patch.success) return invalid(c, patch.error)
        const settings = deps.settings.read()
        const names = pick(settings.names, [address], false)
        const signatures = pick(settings.signatures, [address], false)
        if (patch.data.name) names[address] = patch.data.name
        if (patch.data.signature) signatures[address] = patch.data.signature
        const changed = { ...settings, names, signatures }
        deps.settings.write(changed)
        return c.json(settingsFor(changed, scope))
    })

    owners.post('/codes', async (c: ApiContext) => {
        const request = codeRequestSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const viewer = c.get('viewer')
        const now = Date.now()
        if (request.data.kind === 'link') {
            const link: z.input<typeof codeResultSchema> = await createLink(sql, {
                kind: 'link',
                userId: viewer.userId,
                now,
            })
            return c.json(link, 201)
        }
        const { userId } = request.data
        if (!userExists(sql, userId)) return failure(c, 404, 'not_found', 'No such person')
        const invite: z.input<typeof codeResultSchema> = await createLink(sql, {
            kind: 'invite',
            userId,
            now,
        })
        return c.json(invite, 201)
    })

    app.get('/pairings/:code', async (c: ApiContext) => {
        const info = await pairingInfo(sql, c.req.param('code') ?? '', Date.now())
        return info
            ? c.json(info)
            : failure(c, 404, 'code_invalid', 'No browser is waiting with this code')
    })

    app.post('/pairings/:code/approve', async (c: ApiContext) => {
        const approved = await approvePairing(sql, {
            code: c.req.param('code') ?? '',
            userId: c.get('viewer').userId,
            now: Date.now(),
        })
        return approved
            ? c.body(null, 204)
            : failure(c, 404, 'code_invalid', 'No browser is waiting with this code')
    })

    owners.get('/people', (c: ApiContext) => c.json(listUsers(sql)))

    owners.post('/people', async (c: ApiContext) => {
        const request = userCreateSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const unknown = unknownAddresses(c, request.data.addresses)
        if (unknown) return unknown
        const { password } = request.data
        const stored = password ? await storedPassword(password) : null
        const id = createUser(sql, request.data, stored, Date.now())
        if (id === null) return usernameTaken(c)
        return c.json(
            listUsers(sql).find((user) => user.id === id),
            201
        )
    })

    owners.patch('/people/:id', async (c: ApiContext) => {
        const id = userIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return failure(c, 404, 'not_found', 'No such person')
        const patch = userPatchSchema.safeParse(await jsonBody(c))
        if (!patch.success) return invalid(c, patch.error)
        const unknown = unknownAddresses(c, patch.data.addresses ?? [])
        if (unknown) return unknown
        return userChanged(
            c,
            storage.transactionSync(() => updateUser(sql, id.data, patch.data))
        )
    })

    owners.put('/people/:id/password', async (c: ApiContext) => {
        const id = userIdSchema.safeParse(c.req.param('id') ?? '')
        if (!(id.success && userExists(sql, id.data))) {
            return failure(c, 404, 'not_found', 'No such person')
        }
        if (id.data === c.get('viewer').userId) {
            return failure(c, 409, 'invalid_request', 'Change your own password in Settings')
        }
        if (!signInOf(sql, id.data).username) {
            return failure(c, 409, 'invalid_request', 'Give this person a username first')
        }
        const request = passwordResetSchema.safeParse(await jsonBody(c))
        if (!request.success) return invalid(c, request.error)
        const { password } = request.data
        const stored = password ? await storedPassword(password) : null
        storage.transactionSync(() => {
            setPassword(sql, id.data, stored)
            signOutPerson(sql, id.data)
        })
        return c.body(null, 204)
    })

    owners.delete('/people/:id', (c: ApiContext) => {
        const id = userIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return failure(c, 404, 'not_found', 'No such person')
        return userChanged(
            c,
            storage.transactionSync(() => deleteUser(sql, id.data))
        )
    })

    owners.get('/webhooks', (c: ApiContext) => {
        const list: z.input<typeof webhookListSchema> = { webhooks: listWebhooks(sql) }
        return c.json(list)
    })

    owners.post('/webhooks', async (c: ApiContext) => {
        const input = webhookInputSchema.safeParse(await jsonBody(c))
        if (!input.success) return invalid(c, input.error)
        const created = createWebhook(sql, input.data, Date.now())
        return created
            ? c.json(created, 201)
            : failure(c, 409, 'too_many_webhooks', `A mailbox can have ${MAX_WEBHOOKS} webhooks`)
    })

    owners.patch('/webhooks/:id', async (c: ApiContext) => {
        const id = webhookIdSchema.safeParse(c.req.param('id') ?? '')
        if (!id.success) return failure(c, 404, 'not_found', 'No such webhook')
        const patch = webhookPatchSchema.safeParse(await jsonBody(c))
        if (!patch.success) return invalid(c, patch.error)
        const updated = updateWebhook(sql, Number(id.data), patch.data, Date.now())
        return updated ? c.json(updated) : failure(c, 404, 'not_found', 'No such webhook')
    })

    owners.delete('/webhooks/:id', (c: ApiContext) => {
        const id = webhookIdSchema.safeParse(c.req.param('id') ?? '')
        return id.success && deleteWebhook(sql, Number(id.data))
            ? c.body(null, 204)
            : failure(c, 404, 'not_found', 'No such webhook')
    })

    owners.post('/webhooks/:id/test', async (c: ApiContext) => {
        const id = webhookIdSchema.safeParse(c.req.param('id') ?? '')
        const delivery = id.success
            ? await testWebhook(sql, { id: Number(id.data), now: Date.now() })
            : null
        return delivery ? c.json(delivery) : failure(c, 404, 'not_found', 'No such webhook')
    })

    // One by one, and not with app.route, whose middleware would also refuse members on every
    // other path
    for (const route of owners.routes) app.on(route.method, route.path, ownersOnly, route.handler)
    return app
}
