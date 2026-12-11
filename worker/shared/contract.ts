import * as z from 'zod/mini'

export const APP_ID = 'cloudflare-mail'
export const WORKER_VERSION = 17
export const MAX_RECIPIENTS = 50
export const SIGNATURE_LINE = 'Sent with FlareMail.app'
export const MAX_ATTACHMENTS = 32
export const MAX_MESSAGE_BYTES = 25 * 1024 * 1024
export const MAX_DRAFTS = 500
export const MINUTE_MS = 60_000
export const LINK_MS = 10 * MINUTE_MS
export const TOUCH_INTERVAL_MS = 60 * 60 * 1000
export const ATTACHMENT_LINK_SECONDS = 24 * 60 * 60

// base64 grows files by a third, and line breaks add about 3%
export function estimatedMessageBytes(textBytes: number, fileBytes: readonly number[]) {
    const files = fileBytes.reduce((sum, size) => sum + Math.ceil(size / 3) * 4 * 1.03, 0)
    return files + textBytes * 2 + 32 * 1024
}

const ROW_ID = /^[1-9]\d{0,15}$/u
const DEVICE_ID = /^[\w-]{22}$/u
const USER_ID = /^[\w-]{22,32}$/u
const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/u
const PASSWORD_KEY = /^[\w-]{43}$/u
const PASSWORD_SALT = /^[\w-]{22}$/u

export function baseAddress(address: string) {
    const normalized = address.trim().toLowerCase()
    const at = normalized.indexOf('@')
    const plus = normalized.indexOf('+')
    return plus > 0 && plus < at ? normalized.slice(0, plus) + normalized.slice(at) : normalized
}

const rowId = z.string().check(z.regex(ROW_ID))
const text = (min: number, max: number) => z.string().check(z.minLength(min), z.maxLength(max))

export const threadIdSchema = rowId.brand<'ThreadId'>()
export const messageIdSchema = rowId.brand<'MessageId'>()
export const attachmentIdSchema = rowId.brand<'AttachmentId'>()
export const uploadIdSchema = z.uuid().brand<'UploadId'>()
export const deviceIdSchema = z.string().check(z.regex(DEVICE_ID)).brand<'DeviceId'>()
export const userIdSchema = z.string().check(z.regex(USER_ID)).brand<'UserId'>()
export const labelIdSchema = rowId.brand<'LabelId'>()
export const draftIdSchema = z.uuid().brand<'DraftId'>()

export const mailboxSchema = z.enum(['inbox', 'archive', 'trash'])
export const viewSchema = z.enum(['inbox', 'archive', 'trash', 'sent', 'starred', 'other'])

export const MAX_LABELS = 500
export const labelColorSchema = z.enum([
    'gray',
    'red',
    'orange',
    'yellow',
    'green',
    'teal',
    'blue',
    'purple',
])
const labelNameSchema = z.string().check(z.trim(), z.minLength(1), z.maxLength(80))
export const labelSchema = z.object({
    id: labelIdSchema,
    name: z.string(),
    color: labelColorSchema,
})
export const labelListSchema = z.object({ labels: z.array(labelSchema) })
export const labelInputSchema = z.object({ name: labelNameSchema, color: labelColorSchema })
export const labelPatchSchema = z.object({
    name: z.optional(labelNameSchema),
    color: z.optional(labelColorSchema),
})

const addressSchema = z.string().check(z.trim(), z.maxLength(320), z.regex(ADDRESS))

export const personSchema = z.object({ name: text(0, 200), address: addressSchema })
export const participantSchema = z.object({
    name: z.string(),
    address: z.string(),
    me: z.boolean(),
})

export const storedPersonSchema = z.object({ name: z.string(), address: z.string() })

export const threadSummarySchema = z.object({
    id: threadIdSchema,
    mailbox: mailboxSchema,
    subject: z.string(),
    snippet: z.string(),
    latestAt: z.number(),
    messageCount: z.number(),
    unreadCount: z.number(),
    starred: z.boolean(),
    hasAttachments: z.boolean(),
    participants: z.array(participantSchema),
    sentTo: z._default(z.array(storedPersonSchema), []),
    ownAddress: z.string(),
    labels: z._default(z.array(labelIdSchema), []),
})

export const threadPageSchema = z.object({
    threads: z.array(threadSummarySchema),
    nextCursor: z.nullable(z.string()),
})

export const authResultsSchema = z.object({
    spf: z.nullable(z.string()),
    dkim: z.nullable(z.string()),
    dmarc: z.nullable(z.string()),
})

export const attachmentSchema = z.object({
    id: attachmentIdSchema,
    filename: z.string(),
    mimeType: z.string(),
    size: z.number(),
    inline: z.boolean(),
    url: z.string(),
})

export const bodyStateSchema = z.enum(['pending', 'html', 'text', 'failed'])

export const messageSchema = z.object({
    id: messageIdSchema,
    threadId: threadIdSchema,
    direction: z.enum(['in', 'out']),
    from: storedPersonSchema,
    to: z.array(storedPersonSchema),
    cc: z.array(storedPersonSchema),
    bcc: z.array(storedPersonSchema),
    replyTo: z.array(storedPersonSchema),
    subject: z.string(),
    snippet: z.string(),
    date: z.number(),
    read: z.boolean(),
    size: z.number(),
    auth: z.nullable(authResultsSchema),
    listUnsubscribe: z.nullable(z.string()),
    body: bodyStateSchema,
    attachments: z.array(attachmentSchema),
    rfcMessageId: z.nullable(z.string()),
})

export const threadDetailSchema = z.object({
    thread: threadSummarySchema,
    messages: z.array(messageSchema),
})

export const bodySchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('html'), html: z.string() }),
    z.object({ kind: z.literal('text'), text: z.string() }),
    z.object({ kind: z.literal('pending') }),
    z.object({ kind: z.literal('failed') }),
])

export const threadActionSchema = z.enum([
    'inbox',
    'archive',
    'trash',
    'delete',
    'read',
    'unread',
    'star',
    'unstar',
])

export const labelActionSchema = z.enum(['label', 'unlabel'])

const threadIdsSchema = z.array(threadIdSchema).check(z.minLength(1), z.maxLength(500))
export const threadActionRequestSchema = z.discriminatedUnion('action', [
    z.object({ ids: threadIdsSchema, action: threadActionSchema }),
    z.object({ ids: threadIdsSchema, action: labelActionSchema, label: labelIdSchema }),
])

export const sendContextSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('new') }),
    z.object({ kind: z.literal('reply'), messageId: messageIdSchema }),
    z.object({
        kind: z.literal('forward'),
        messageId: messageIdSchema,
        attachmentIds: z.array(attachmentIdSchema).check(z.maxLength(MAX_ATTACHMENTS)),
    }),
])

const sentFileSchema = z.object({
    id: uploadIdSchema,
    filename: text(1, 255),
    mimeType: text(3, 255),
    inline: z.optional(z.boolean()),
})

export const sendRequestSchema = z
    .object({
        idempotencyKey: z.uuid(),
        from: personSchema,
        to: z.array(personSchema),
        cc: z.array(personSchema),
        bcc: z.array(personSchema),
        subject: text(0, 998),
        text: text(0, 1_000_000),
        html: z.optional(text(0, 5_000_000)),
        uploads: z.array(sentFileSchema).check(z.maxLength(MAX_ATTACHMENTS)),
        context: sendContextSchema,
        draftRev: z.optional(z.int().check(z.nonnegative())),
    })
    .check(
        z.refine((request) => {
            const count = request.to.length + request.cc.length + request.bcc.length
            return count >= 1 && count <= MAX_RECIPIENTS
        }, `Between 1 and ${MAX_RECIPIENTS} recipients`)
    )

export const sendResultSchema = z.object({ messageId: messageIdSchema, threadId: threadIdSchema })

export const draftFileSchema = z.object({
    id: uploadIdSchema,
    filename: text(1, 255),
    mimeType: text(3, 255),
    size: z.number(),
    inline: z.boolean(),
})
const draftPeopleSchema = z.array(personSchema).check(z.maxLength(MAX_RECIPIENTS))
export const draftContentSchema = z.object({
    from: personSchema,
    to: draftPeopleSchema,
    cc: draftPeopleSchema,
    bcc: draftPeopleSchema,
    subject: text(0, 998),
    text: text(0, 1_000_000),
    html: z.nullable(text(0, 5_000_000)),
    context: sendContextSchema,
    files: z.array(draftFileSchema).check(z.maxLength(MAX_ATTACHMENTS)),
})
export const draftVisibilitySchema = z.enum(['personal', 'public'])
export const draftAuthorSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('me') }),
    z.object({ kind: z.literal('other'), name: z.string() }),
    z.object({ kind: z.literal('removed') }),
])
export const draftSchema = z.object({
    id: draftIdSchema,
    rev: z.number(),
    updatedAt: z.number(),
    threadId: z.nullable(threadIdSchema),
    content: draftContentSchema,
    visibility: z._default(draftVisibilitySchema, 'personal'),
    author: z._default(draftAuthorSchema, { kind: 'me' }),
})
export const draftListSchema = z.object({ drafts: z.array(draftSchema) })
export const draftSummarySchema = z.object({
    id: draftIdSchema,
    rev: z.number(),
    updatedAt: z.number(),
    threadId: z.nullable(threadIdSchema),
    visibility: draftVisibilitySchema,
    author: draftAuthorSchema,
    from: personSchema,
    to: draftPeopleSchema,
    cc: draftPeopleSchema,
    bcc: draftPeopleSchema,
    subject: z.string(),
    snippet: z.string(),
    attachmentCount: z.number(),
})
export const draftSummaryListSchema = z.object({ drafts: z.array(draftSummarySchema) })
export const draftSaveSchema = z.object({
    rev: z.number(),
    content: draftContentSchema,
    visibility: z.optional(draftVisibilitySchema),
})
export const draftSavedSchema = z.object({ rev: z.number(), updatedAt: z.number() })

export const recipientsSchema = z.object({ refused: z.array(z.string()) })

export const uploadResultSchema = z.object({ id: uploadIdSchema, size: z.number() })

export const healthSchema = z.object({
    app: z.literal(APP_ID),
    version: z.number(),
    web: z._default(z.nullable(z.string()), null),
})

export const statusSchema = z.object({
    app: z.literal(APP_ID),
    version: z.number(),
    schema: z.number(),
    storage: z.object({ r2Bytes: z.number(), dbBytes: z.number() }),
    inboxUnread: z.number(),
    unreadByAddress: z._default(z.record(z.string(), z.number()), {}),
    changes: z._default(z.number(), 0),
    unreadByLabel: z._default(z.record(z.string(), z.number()), {}),
    otherUnread: z._default(z.number(), 0),
    drafts: z.optional(z.number()),
    draftChanges: z.optional(z.number()),
})

export const storageOverviewSchema = z.object({
    conversations: z.array(
        z.object({
            id: threadIdSchema,
            mailbox: mailboxSchema,
            subject: z.string(),
            latestAt: z.number(),
            participants: z.array(storedPersonSchema),
            bytes: z.number(),
        })
    ),
    attachments: z.array(
        z.object({
            id: attachmentIdSchema,
            threadId: threadIdSchema,
            filename: z.string(),
            mimeType: z.string(),
            bytes: z.number(),
            subject: z.string(),
            date: z.number(),
        })
    ),
    trash: z.object({ threads: z.number(), bytes: z.number() }),
})

export const emptyTrashResultSchema = z.object({ threads: z.number() })

export const eraseFilesResultSchema = z.object({ deleted: z.number(), done: z.boolean() })

export const platformSchema = z.enum(['ios', 'android', 'web'])

export const enrollRequestSchema = z.object({ name: text(1, 100), platform: platformSchema })

export const enrollResultSchema = z.object({ deviceId: deviceIdSchema, token: z.string() })

export const deviceSchema = z.object({
    id: deviceIdSchema,
    name: z.string(),
    platform: z.string(),
    createdAt: z.number(),
    lastSeenAt: z.number(),
    current: z.boolean(),
    push: z.boolean(),
    pushPreview: z._default(z.boolean(), true),
    pushExcerpt: z.optional(z.boolean()),
    userId: z.optional(userIdSchema),
})

export const devicePatchSchema = z.object({
    name: z.optional(text(1, 100)),
    pushToken: z.optional(z.nullable(text(1, 2048))),
    pushPreview: z.optional(z.boolean()),
    pushExcerpt: z.optional(z.boolean()),
})

export const contactSchema = z.object({
    name: z.string(),
    address: z.string(),
    sentCount: z.number(),
    lastAt: z.number(),
})

export const replacedRuleSchema = z.object({
    enabled: z.boolean(),
    actions: z.array(z.object({ type: z.string(), value: z.optional(z.array(z.string())) })),
})

export const settingsSchema = z.object({
    signatures: z.record(z.string(), text(0, 2000)),
    names: z._default(z.record(z.string(), text(0, 200)), {}),
    forwardCopies: z.record(z.string(), addressSchema),
    replacedRules: z._default(z.record(z.string(), replacedRuleSchema), {}),
    addresses: z._default(z.array(addressSchema), []),
})

const DOMAIN =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/u

export const otherMailSchema = z.enum(['keep', 'refuse'])

export const mailboxSettingsSchema = z.object({
    domains: z.array(z.string().check(z.regex(DOMAIN))),
    otherMail: otherMailSchema,
})

export const mailboxPatchSchema = z.object({
    domains: z.optional(
        z.array(z.string().check(z.trim(), z.toLowerCase(), z.regex(DOMAIN))).check(z.maxLength(50))
    ),
    otherMail: z.optional(otherMailSchema),
})

export const addressCreateSchema = z.object({ address: addressSchema })

export const addressPatchSchema = z.object({
    name: text(0, 200),
    signature: text(0, 2000),
})

export const addressListSchema = z.object({ addresses: z.array(z.string()) })

export const upgradeSchema = z.object({ available: z.boolean() })

export const copySchema = z.object({ key: z.string(), to: z.string(), refused: z.boolean() })
export const copyListSchema = z.object({ copies: z.array(copySchema) })
export const copyRequestSchema = z.object({
    to: z.string().check(z.trim(), z.toLowerCase(), z.maxLength(320), z.regex(ADDRESS)),
})

export const roleSchema = z.enum(['owner', 'member'])

export const PASSWORD_ROUNDS = 600_000
export const PASSWORD_MIN_LENGTH = 8

export const usernameSchema = z
    .string()
    .check(
        z.trim(),
        z.toLowerCase(),
        z.regex(
            USERNAME,
            'A username has 3 to 32 letters, digits, dots, dashes and underscores, and starts with a letter or digit'
        )
    )

export const passwordKeySchema = z.string().check(z.regex(PASSWORD_KEY))
export const passwordSaltSchema = z.string().check(z.regex(PASSWORD_SALT))

export const newPasswordSchema = z.object({
    salt: passwordSaltSchema,
    rounds: z.int().check(z.gte(PASSWORD_ROUNDS), z.lte(10 * PASSWORD_ROUNDS)),
    key: passwordKeySchema,
})

export const passwordParamsRequestSchema = z.object({ username: usernameSchema })

export const passwordParamsSchema = z.object({ salt: passwordSaltSchema, rounds: z.number() })

export const passwordChangeSchema = z.object({
    current: z.optional(passwordKeySchema),
    password: newPasswordSchema,
})

export const passwordResetSchema = z.object({ password: z.nullable(newPasswordSchema) })

export const userSchema = z.object({
    id: userIdSchema,
    name: z.string(),
    role: roleSchema,
    addresses: z.array(z.string()),
    devices: z.number(),
    createdAt: z.number(),
    username: z.optional(z.nullable(z.string())),
    hasPassword: z.optional(z.boolean()),
})

export const userCreateSchema = z.object({
    name: text(1, 100),
    role: roleSchema,
    addresses: z.array(addressSchema).check(z.maxLength(100)),
    username: usernameSchema,
    password: z.optional(newPasswordSchema),
})

export const userPatchSchema = z.object({
    name: z.optional(text(1, 100)),
    role: z.optional(roleSchema),
    addresses: z.optional(z.array(addressSchema).check(z.maxLength(100))),
    username: z.optional(usernameSchema),
})

export const meSchema = z.object({
    id: userIdSchema,
    name: z.string(),
    role: roleSchema,
    addresses: z.array(z.string()),
    deviceId: deviceIdSchema,
    username: z.optional(z.nullable(z.string())),
    hasPassword: z.optional(z.boolean()),
})

export const mePatchSchema = z.object({
    name: z.optional(text(0, 100)),
    username: z.optional(usernameSchema),
})

export const codeRequestSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('link') }),
    z.object({ kind: z.literal('invite'), userId: userIdSchema }),
])

export const codeResultSchema = z.object({ code: z.string(), expiresAt: z.number() })

export const sessionModeSchema = z.enum(['cookie', 'token'])

export const sessionRequestSchema = z.object({
    code: text(20, 200),
    name: text(1, 100),
    platform: platformSchema,
    mode: sessionModeSchema,
})

export const loginRequestSchema = z.object({
    username: usernameSchema,
    key: passwordKeySchema,
    name: text(1, 100),
    platform: platformSchema,
    mode: sessionModeSchema,
})

export const sessionResultSchema = z.object({
    deviceId: deviceIdSchema,
    userId: userIdSchema,
    token: z.optional(z.string()),
})

export const pairingRequestSchema = z.object({ name: text(1, 100), platform: platformSchema })

export const pairingStartSchema = z.object({
    code: z.string(),
    secret: z.string(),
    expiresAt: z.number(),
})

export const pairingInfoSchema = z.object({
    name: z.string(),
    platform: z.string(),
    createdAt: z.number(),
    expiresAt: z.number(),
})

export const pairingClaimSchema = z.object({ secret: text(20, 200), mode: sessionModeSchema })

export const pairingClaimResultSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('waiting'), expiresAt: z.number() }),
    z.object({ kind: z.literal('approved'), session: sessionResultSchema }),
])

// Requests are signed as Standard Webhooks sign them (https://www.standardwebhooks.com):
// webhook-signature holds "v1," and the base64 HMAC-SHA-256 of
// "<webhook-id>.<webhook-timestamp>.<body>", with the bytes of the secret after "whsec_" as the key.
export const MAX_WEBHOOKS = 10
export const webhookIdSchema = rowId.brand<'WebhookId'>()
const WEBHOOK_URL = /^(?:https:\/\/|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/)\S+$/u
const webhookUrlSchema = z.string().check(z.trim(), z.maxLength(2000), z.regex(WEBHOOK_URL))
export const webhookEventTypeSchema = z.enum(['message.received', 'webhook.test'])
export const webhookDeliverySchema = z.object({
    id: z.string(),
    type: webhookEventTypeSchema,
    createdAt: z.number(),
    state: z.enum(['pending', 'delivered', 'failed']),
    attempts: z.number(),
    nextAttemptAt: z.nullable(z.number()),
    lastAttemptAt: z.nullable(z.number()),
    lastStatus: z.nullable(z.number()),
    lastAnswer: z.nullable(z.string()),
})
export const webhookSchema = z.object({
    id: webhookIdSchema,
    url: z.string(),
    secret: z.string(),
    addresses: z.array(z.string()),
    includeText: z.boolean(),
    enabled: z.boolean(),
    disabledReason: z.nullable(z.string()),
    createdAt: z.number(),
    deliveries: z.array(webhookDeliverySchema),
})
export const webhookListSchema = z.object({ webhooks: z.array(webhookSchema) })
export const webhookInputSchema = z.object({
    url: webhookUrlSchema,
    addresses: z.array(addressSchema).check(z.maxLength(100)),
    includeText: z.boolean(),
})
export const webhookPatchSchema = z.object({
    url: z.optional(webhookUrlSchema),
    addresses: z.optional(z.array(addressSchema).check(z.maxLength(100))),
    includeText: z.optional(z.boolean()),
    enabled: z.optional(z.boolean()),
})
export const webhookMessageSchema = z.object({
    messageId: messageIdSchema,
    threadId: threadIdSchema,
    ownAddress: z.string(),
    from: storedPersonSchema,
    to: z.array(storedPersonSchema),
    cc: z.array(storedPersonSchema),
    subject: z.string(),
    snippet: z.string(),
    date: z.number(),
    attachments: z.array(
        z.object({
            filename: z.string(),
            mimeType: z.string(),
            size: z.number(),
            inline: z.boolean(),
        })
    ),
    text: z.optional(z.string()),
    textTruncated: z.optional(z.boolean()),
})
export const webhookEventSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('message.received'),
        timestamp: z.string(),
        data: webhookMessageSchema,
    }),
    z.object({
        type: z.literal('webhook.test'),
        timestamp: z.string(),
        data: z.object({ webhookId: webhookIdSchema }),
    }),
])

export const apiErrorCodeSchema = z.enum([
    'unauthorized',
    'device_revoked',
    'enrollment_invalid',
    'not_found',
    'invalid_request',
    'payload_too_large',
    'send_in_progress',
    'upload_missing',
    'recipient_not_verified',
    'recipient_suppressed',
    'too_many_recipients',
    'too_many_attachments',
    'message_too_large',
    'sender_not_ready',
    'sending_paused',
    'daily_limit',
    'rate_limited',
    'send_failed',
    'internal',
    'forbidden',
    'code_invalid',
    'too_many_pairings',
    'label_exists',
    'too_many_labels',
    'draft_changed',
    'too_many_drafts',
    'too_many_webhooks',
    'address_unknown',
    'domain_unknown',
    'login_invalid',
    'login_wait',
    'username_taken',
    'password_invalid',
])

export const apiErrorSchema = z.object({
    error: z.object({
        code: apiErrorCodeSchema,
        message: z.string(),
        cloudflareCode: z.optional(z.string()),
        recipients: z.optional(z.array(z.string())),
    }),
})

export type ThreadId = z.infer<typeof threadIdSchema>
export type MessageId = z.infer<typeof messageIdSchema>
export type AttachmentId = z.infer<typeof attachmentIdSchema>
export type UploadId = z.infer<typeof uploadIdSchema>
export type DeviceId = z.infer<typeof deviceIdSchema>
export type Mailbox = z.infer<typeof mailboxSchema>
export type View = z.infer<typeof viewSchema>
export type Person = z.infer<typeof personSchema>
export type Participant = z.infer<typeof participantSchema>
export type ThreadSummary = z.infer<typeof threadSummarySchema>
export type ThreadPage = z.infer<typeof threadPageSchema>
export type AuthResults = z.infer<typeof authResultsSchema>
export type Attachment = z.infer<typeof attachmentSchema>
export type BodyState = z.infer<typeof bodyStateSchema>
export type Message = z.infer<typeof messageSchema>
export type ThreadDetail = z.infer<typeof threadDetailSchema>
export type Body = z.infer<typeof bodySchema>
export type ThreadAction = z.infer<typeof threadActionSchema>
export type LabelAction = z.infer<typeof labelActionSchema>
export type ThreadActionRequest = z.infer<typeof threadActionRequestSchema>
export type LabelId = z.infer<typeof labelIdSchema>
export type LabelColor = z.infer<typeof labelColorSchema>
export type Label = z.infer<typeof labelSchema>
export type LabelInput = z.infer<typeof labelInputSchema>
export type LabelPatch = z.infer<typeof labelPatchSchema>
export type DraftId = z.infer<typeof draftIdSchema>
export type DraftFile = z.infer<typeof draftFileSchema>
export type DraftContent = z.infer<typeof draftContentSchema>
export type Draft = z.infer<typeof draftSchema>
export type DraftSummary = z.infer<typeof draftSummarySchema>
export type DraftVisibility = z.infer<typeof draftVisibilitySchema>
export type DraftAuthor = z.infer<typeof draftAuthorSchema>
export type DraftSave = z.infer<typeof draftSaveSchema>
export type SendContext = z.infer<typeof sendContextSchema>
export type SendRequest = z.infer<typeof sendRequestSchema>
export type SendResult = z.infer<typeof sendResultSchema>
export type UploadResult = z.infer<typeof uploadResultSchema>
export type Health = z.infer<typeof healthSchema>
export type Status = z.infer<typeof statusSchema>
export type StorageOverview = z.infer<typeof storageOverviewSchema>
export type Platform = z.infer<typeof platformSchema>
export type EnrollRequest = z.infer<typeof enrollRequestSchema>
export type EnrollResult = z.infer<typeof enrollResultSchema>
export type Device = z.infer<typeof deviceSchema>
export type DevicePatch = z.infer<typeof devicePatchSchema>
export type Contact = z.infer<typeof contactSchema>
export type Settings = z.infer<typeof settingsSchema>
export type ReplacedRule = z.infer<typeof replacedRuleSchema>
export type UserId = z.infer<typeof userIdSchema>
export type Role = z.infer<typeof roleSchema>
export type User = z.infer<typeof userSchema>
export type UserCreate = z.infer<typeof userCreateSchema>
export type UserPatch = z.infer<typeof userPatchSchema>
export type NewPassword = z.infer<typeof newPasswordSchema>
export type PasswordChange = z.infer<typeof passwordChangeSchema>
export type OtherMail = z.infer<typeof otherMailSchema>
export type MailboxSettings = z.infer<typeof mailboxSettingsSchema>
export type MailboxPatch = z.infer<typeof mailboxPatchSchema>
export type AddressCreate = z.infer<typeof addressCreateSchema>
export type AddressPatch = z.infer<typeof addressPatchSchema>
export type AddressList = z.infer<typeof addressListSchema>
export type Me = z.infer<typeof meSchema>
export type CodeRequest = z.infer<typeof codeRequestSchema>
export type Copy = z.infer<typeof copySchema>
export type CopyRequest = z.infer<typeof copyRequestSchema>
export type CodeResult = z.infer<typeof codeResultSchema>
export type SessionMode = z.infer<typeof sessionModeSchema>
export type SessionRequest = z.infer<typeof sessionRequestSchema>
export type SessionResult = z.infer<typeof sessionResultSchema>
export type PairingRequest = z.infer<typeof pairingRequestSchema>
export type PairingStart = z.infer<typeof pairingStartSchema>
export type PairingInfo = z.infer<typeof pairingInfoSchema>
export type PairingClaim = z.infer<typeof pairingClaimSchema>
export type PairingClaimResult = z.infer<typeof pairingClaimResultSchema>
export type WebhookId = z.infer<typeof webhookIdSchema>
export type WebhookEventType = z.infer<typeof webhookEventTypeSchema>
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>
export type Webhook = z.infer<typeof webhookSchema>
export type WebhookInput = z.infer<typeof webhookInputSchema>
export type WebhookPatch = z.infer<typeof webhookPatchSchema>
export type WebhookMessage = z.infer<typeof webhookMessageSchema>
export type WebhookEvent = z.infer<typeof webhookEventSchema>
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>
export type ApiError = z.infer<typeof apiErrorSchema>
