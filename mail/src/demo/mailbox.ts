import {
    type AddressCreate,
    type AddressPatch,
    APP_ID,
    addressCreateSchema,
    attachmentIdSchema,
    type Body,
    baseAddress,
    type CodeRequest,
    type CopyRequest,
    type DeviceId,
    type Draft,
    type DraftId,
    type DraftSave,
    type DraftSummary,
    draftIdSchema,
    type LabelId,
    type LabelInput,
    type LabelPatch,
    labelIdSchema,
    type MailboxPatch,
    type Message,
    type MessageId,
    messageIdSchema,
    type NewPassword,
    type PasswordChange,
    type SendRequest,
    SIGNATURE_LINE,
    type ThreadActionRequest,
    type ThreadDetail,
    type ThreadId,
    threadIdSchema,
    type UploadId,
    type UserCreate,
    type UserId,
    type UserPatch,
    userIdSchema,
    type WebhookDelivery,
    type WebhookId,
    type WebhookInput,
    type WebhookPatch,
    WORKER_VERSION,
    webhookIdSchema,
} from '@flaremail/worker/contract'
import {
    bytesOf,
    type Condition,
    type Place,
    parseSearch,
    startOfDay,
} from '@flaremail/worker/search'
import * as z from 'zod/mini'
import { type DemoSnapshot, demoSnapshotSchema, RAW_PATH, SNAPSHOT_PATH } from '@/demo/snapshot.ts'
import type { Mailbox, ThisDevice, ThreadListQuery } from '@/lib/connection.ts'
import { MailError } from '@/lib/connection.ts'

const PAGE_SIZE = 50
const CODE_MS = 10 * 60 * 1000
const TIME = /^(?:date|.+At)$/u
const WORD = /[^\p{L}\p{N}]+/u
const MARKS = /\p{M}/gu
const TAG = /<[^>]*>/gu
const SPACE = /\s+/gu
const sameName = new Intl.Collator(undefined, { sensitivity: 'accent' })

interface Upload {
    file: Blob
    inline: string
    link: string
}

interface State extends Omit<DemoSnapshot, 'threads' | 'bodies' | 'drafts'> {
    threads: Map<ThreadId, ThreadDetail>
    bodies: Map<MessageId, Body>
    drafts: Map<DraftId, Draft>
    index: Map<MessageId, MessageIndex>
    nextId: number
}

interface MessageIndex {
    words: string[]
    subject: string[]
    sender: string[]
    recipients: string[]
}

function moved(value: unknown, by: number): unknown {
    if (Array.isArray(value)) return value.map((each) => moved(each, by))
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(
        Object.entries(value).map(([key, each]) => [
            key,
            typeof each === 'number' && TIME.test(key) ? each + by : moved(each, by),
        ])
    )
}

function textOf(body: Body | undefined) {
    if (body?.kind === 'text') return body.text
    if (body?.kind === 'html') return body.html.replace(TAG, ' ')
    return ''
}

const tokens = (text: string) =>
    text.normalize('NFKD').replace(MARKS, '').toLowerCase().split(WORD).filter(Boolean)

const peopleText = (people: readonly { name: string; address: string }[]) =>
    people.map((person) => `${person.name} ${person.address}`).join(' ')

function indexOf(message: Message, body: Body | undefined): MessageIndex {
    const files = message.attachments.filter((file) => !file.inline).map((file) => file.filename)
    const recipients = [...message.to, ...message.cc, ...message.bcc]
    return {
        words: tokens(
            [
                message.subject,
                peopleText([message.from, ...recipients]),
                textOf(body),
                ...files,
            ].join(' ')
        ),
        subject: tokens(message.subject),
        sender: tokens(peopleText([message.from])),
        recipients: tokens(peopleText(recipients)),
    }
}

async function load(): Promise<State> {
    const response = await fetch(SNAPSHOT_PATH)
    const raw: unknown = await response.json()
    const { takenAt } = z.object({ takenAt: z.number() }).parse(raw)
    const snapshot = demoSnapshotSchema.parse(moved(raw, Date.now() - takenAt))
    const bodies = new Map(
        Object.entries(snapshot.bodies).map(([id, body]) => [messageIdSchema.parse(id), body])
    )
    const threads = new Map(snapshot.threads.map((detail) => [detail.thread.id, detail]))
    const ids = [
        ...snapshot.threads.flatMap((detail) => [
            detail.thread.id,
            ...detail.messages.flatMap((message) => [
                message.id,
                ...message.attachments.map((file) => file.id),
            ]),
        ]),
        ...snapshot.labels.map((label) => label.id),
        ...snapshot.webhooks.map((webhook) => webhook.id),
    ]
    return {
        ...snapshot,
        threads,
        bodies,
        drafts: new Map(snapshot.drafts.map((draft) => [draft.id, draft])),
        index: new Map(
            snapshot.threads.flatMap((detail) =>
                detail.messages.map((message) => [
                    message.id,
                    indexOf(message, bodies.get(message.id)),
                ])
            )
        ),
        nextId: Math.max(0, ...ids.map(Number)) + 1,
    }
}

const uploads = new Map<UploadId, Upload>()

let loading: Promise<State> | null = null
const memory = () => {
    loading ??= load()
    return loading
}

async function change() {
    const state = await memory()
    state.status.changes += 1
    return state
}

async function draftChange() {
    const state = await memory()
    state.status.draftChanges = (state.status.draftChanges ?? 0) + 1
    return state
}

function summaryOf(draft: Draft): DraftSummary {
    const { content } = draft
    return {
        id: draft.id,
        rev: draft.rev,
        updatedAt: draft.updatedAt,
        threadId: draft.threadId,
        visibility: draft.visibility,
        author: draft.author,
        from: content.from,
        to: content.to,
        cc: content.cc,
        bcc: content.bcc,
        subject: content.subject,
        snippet: content.text.slice(0, 300),
        attachmentCount: content.files.filter((file) => !file.inline).length,
    }
}

const copy = <T>(value: T) => structuredClone(value)

function copiesOf(forwardCopies: Readonly<Record<string, string>>) {
    return Object.entries(forwardCopies)
        .map(([key, to]) => ({ key, to, refused: false }))
        .toSorted((a, b) => a.key.localeCompare(b.key))
}

function without(record: Readonly<Record<string, string>>, key: string) {
    return Object.fromEntries(Object.entries(record).filter(([each]) => each !== key))
}

const hasAddress = (state: State, address: string) => state.me.addresses.includes(address)

function notFound(what: string): never {
    throw new MailError({
        status: 404,
        code: 'not_found',
        message: `This ${what} no longer exists`,
    })
}

function draftChanged(): never {
    throw new MailError({
        status: 409,
        code: 'draft_changed',
        message: 'This draft changed on another device',
    })
}

function notInDemo(): never {
    throw new MailError({
        status: 400,
        code: 'invalid_request',
        message: 'The demo has no sign-in. Set up your own mailbox to use it.',
    })
}

function nextId(state: State) {
    const id = String(state.nextId)
    state.nextId += 1
    return id
}

function randomText(length: number) {
    const bytes = crypto.getRandomValues(new Uint8Array(length))
    return [...bytes].map((byte) => 'abcdefghijklmnopqrstuvwxyz0123456789'[byte % 36]).join('')
}

const lastSent = (detail: ThreadDetail) =>
    Math.max(
        0,
        ...detail.messages
            .filter((message) => message.direction === 'out')
            .map((message) => message.date)
    )

function phrases(text: string) {
    return text
        .split(' ')
        .map(tokens)
        .filter((parts) => parts.length > 0)
}

function hasPhrase(words: readonly string[], parts: readonly string[]) {
    const last = parts.length - 1
    return words.some((_, start) =>
        parts.every((part, at) => {
            const word = words[start + at]
            return word !== undefined && (at === last ? word.startsWith(part) : word === part)
        })
    )
}

const hasAll = (words: readonly string[], text: string) =>
    phrases(text).every((parts) => hasPhrase(words, parts))

function inPlace(state: State, detail: ThreadDetail, place: Place) {
    const { thread } = detail
    switch (place) {
        case 'inbox':
            return thread.mailbox === 'inbox' && hasAddress(state, thread.ownAddress)
        case 'archive':
        case 'trash':
            return thread.mailbox === place
        case 'sent':
            return lastSent(detail) > 0
        case 'anywhere':
            return true
        default: {
            const exhaustive: never = place
            return exhaustive
        }
    }
}

function matches(
    state: State,
    condition: Condition,
    found: { detail: ThreadDetail; message: Message; zone: string }
) {
    const { detail, message } = found
    const index = state.index.get(message.id)
    if (!index) return false
    switch (condition.kind) {
        case 'word':
            return hasAll(index.words, condition.text)
        case 'without':
            return !phrases(condition.text).some((parts) => hasPhrase(index.words, parts))
        case 'subject':
            return hasAll(index.subject, condition.text)
        case 'from':
            return hasAll(index.sender, condition.text)
        case 'to':
            return hasAll(index.recipients, condition.text)
        case 'larger':
            return message.size > bytesOf(condition.size)
        case 'smaller':
            return message.size < bytesOf(condition.size)
        case 'after':
            return message.date >= startOfDay(condition.day, found.zone)
        case 'before':
            return message.date < startOfDay(condition.day, found.zone)
        case 'attachment':
            return message.attachments.some((file) => !file.inline)
        case 'in':
            return inPlace(state, detail, condition.place)
        case 'is':
            switch (condition.state) {
                case 'starred':
                    return detail.thread.starred
                case 'unread':
                    return detail.thread.unreadCount > 0
                case 'read':
                    return detail.thread.unreadCount === 0
                default: {
                    const exhaustive: never = condition.state
                    return exhaustive
                }
            }
        case 'label': {
            const label = state.labels.find(
                (each) => sameName.compare(each.name, condition.name) === 0
            )
            return label !== undefined && detail.thread.labels.includes(label.id)
        }
        default: {
            const exhaustive: never = condition
            return exhaustive
        }
    }
}

function found(state: State, conditions: readonly Condition[]) {
    if (conditions.length === 0) return []
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const trash = conditions.some(
        (condition) =>
            condition.kind === 'in' &&
            (condition.place === 'trash' || condition.place === 'anywhere')
    )
    return [...state.threads.values()]
        .flatMap((detail) => {
            if (!trash && detail.thread.mailbox === 'trash') return []
            const dates = detail.messages
                .filter((message) =>
                    conditions.every((condition) =>
                        matches(state, condition, { detail, message, zone })
                    )
                )
                .map((message) => message.date)
            return dates.length === 0 ? [] : [{ detail, latest: Math.max(...dates) }]
        })
        .sort(
            (a, b) => b.latest - a.latest || Number(b.detail.thread.id) - Number(a.detail.thread.id)
        )
        .map((hit) => hit.detail)
}

function listed(state: State, query: ThreadListQuery) {
    const all = [...state.threads.values()]
    const newest = (a: ThreadDetail, b: ThreadDetail) =>
        b.thread.latestAt - a.thread.latestAt || Number(b.thread.id) - Number(a.thread.id)
    switch (query.kind) {
        case 'view': {
            const inView = all.filter(({ thread }) => {
                if (query.unread && thread.unreadCount === 0) return false
                if (query.address !== null && thread.ownAddress !== query.address.toLowerCase()) {
                    return false
                }
                switch (query.view) {
                    case 'inbox':
                        return thread.mailbox === 'inbox' && hasAddress(state, thread.ownAddress)
                    case 'other':
                        return thread.mailbox === 'inbox' && !hasAddress(state, thread.ownAddress)
                    case 'archive':
                    case 'trash':
                        return thread.mailbox === query.view
                    case 'starred':
                        return thread.starred && thread.mailbox !== 'trash'
                    case 'sent':
                        return thread.mailbox !== 'trash'
                    default: {
                        const exhaustive: never = query.view
                        return exhaustive
                    }
                }
            })
            if (query.view !== 'sent') return inView.sort(newest)
            return inView
                .filter((detail) => lastSent(detail) > 0)
                .sort((a, b) => lastSent(b) - lastSent(a) || newest(a, b))
        }
        case 'label':
            return all
                .filter(
                    ({ thread }) =>
                        thread.mailbox !== 'trash' && thread.labels.includes(query.label)
                )
                .sort(newest)
        case 'search':
            return found(state, parseSearch(query.text))
        default: {
            const exhaustive: never = query
            return exhaustive
        }
    }
}

function unreadCount(detail: ThreadDetail) {
    return detail.messages.filter((message) => !message.read).length
}

function apply(state: State, request: ThreadActionRequest) {
    for (const id of request.ids) {
        const detail = state.threads.get(id)
        if (!detail) continue
        const { thread } = detail
        switch (request.action) {
            case 'inbox':
            case 'archive':
            case 'trash':
                thread.mailbox = request.action
                break
            case 'delete':
                state.threads.delete(id)
                break
            case 'read':
                for (const message of detail.messages) message.read = true
                thread.unreadCount = 0
                break
            case 'unread': {
                const newest = detail.messages
                    .toSorted(
                        (a, b) =>
                            (a.direction === 'in' ? 0 : 1) - (b.direction === 'in' ? 0 : 1) ||
                            b.date - a.date
                    )
                    .at(0)
                if (newest) newest.read = false
                thread.unreadCount = unreadCount(detail)
                break
            }
            case 'star':
            case 'unstar':
                thread.starred = request.action === 'star'
                break
            case 'label':
                if (!thread.labels.includes(request.label)) thread.labels.push(request.label)
                break
            case 'unlabel':
                thread.labels = thread.labels.filter((label) => label !== request.label)
                break
            default: {
                const exhaustive: never = request
                return exhaustive
            }
        }
    }
}

function parentOf(state: State, messageId: MessageId) {
    for (const detail of state.threads.values()) {
        const message = detail.messages.find((each) => each.id === messageId)
        if (message) return { detail, message }
    }
    return null
}

function send(state: State, request: SendRequest) {
    const now = Date.now()
    const draftId = draftIdSchema.safeParse(request.idempotencyKey)
    const draft = draftId.success ? state.drafts.get(draftId.data) : undefined
    if (request.draftRev !== undefined && (draft?.rev ?? 0) !== request.draftRev) draftChanged()
    const parent =
        request.context.kind === 'new' ? null : parentOf(state, request.context.messageId)
    const messageId = messageIdSchema.parse(nextId(state))
    const text = request.text.replace(SPACE, ' ').trim()
    const { context } = request
    const forwardedIds = context.kind === 'forward' ? context.attachmentIds : []
    const attachments = [
        ...(parent?.message.attachments ?? []).filter((file) => forwardedIds.includes(file.id)),
        ...request.uploads.flatMap((file) => {
            const upload = uploads.get(file.id)
            if (!upload) return []
            return [
                {
                    id: attachmentIdSchema.parse(nextId(state)),
                    filename: file.filename,
                    mimeType: file.mimeType,
                    size: upload.file.size,
                    inline: file.inline ?? false,
                    url: upload.link,
                },
            ]
        }),
    ]
    let detail = parent?.detail
    if (!detail) {
        detail = {
            thread: {
                id: threadIdSchema.parse(nextId(state)),
                mailbox: 'archive',
                subject: request.subject,
                snippet: '',
                latestAt: now,
                messageCount: 0,
                unreadCount: 0,
                starred: false,
                hasAttachments: false,
                participants: [],
                sentTo: [],
                ownAddress: request.from.address,
                labels: [],
            },
            messages: [],
        }
        state.threads.set(detail.thread.id, detail)
    }
    const message: Message = {
        id: messageId,
        threadId: detail.thread.id,
        direction: 'out',
        from: request.from,
        to: request.to,
        cc: request.cc,
        bcc: request.bcc,
        replyTo: [],
        subject: request.subject,
        snippet: text.slice(0, 200),
        date: now,
        read: true,
        size: new Blob([request.html ?? request.text]).size,
        auth: null,
        listUnsubscribe: null,
        body: request.html === undefined ? 'text' : 'html',
        attachments,
        rfcMessageId: `demo-${messageId}@flaremail.app`,
    }
    detail.messages.push(message)
    const { thread } = detail
    thread.latestAt = now
    thread.messageCount += 1
    thread.snippet = message.snippet
    thread.hasAttachments ||= attachments.length > 0
    thread.sentTo = request.to
    if (!thread.participants.some((person) => person.me)) {
        thread.participants.push({ ...request.from, me: true })
    }
    state.bodies.set(
        messageId,
        request.html === undefined
            ? { kind: 'text', text: request.text }
            : { kind: 'html', html: request.html }
    )
    state.index.set(messageId, indexOf(message, state.bodies.get(messageId)))
    for (const person of [...request.to, ...request.cc, ...request.bcc]) {
        const known = state.contacts.find((contact) => contact.address === person.address)
        if (known) {
            known.sentCount += 1
            known.lastAt = now
        } else {
            state.contacts.push({ ...person, sentCount: 1, lastAt: now })
        }
    }
    if (draft) {
        state.drafts.delete(draft.id)
        state.status.draftChanges = (state.status.draftChanges ?? 0) + 1
    }
    return { messageId, threadId: thread.id }
}

function status(state: State) {
    const unread = [...state.threads.values()].filter(
        ({ thread }) => thread.mailbox === 'inbox' && thread.unreadCount > 0
    )
    const inbox = unread.filter(({ thread }) => hasAddress(state, thread.ownAddress))
    const unreadByAddress: Record<string, number> = {}
    for (const { thread } of inbox) {
        unreadByAddress[thread.ownAddress] = (unreadByAddress[thread.ownAddress] ?? 0) + 1
    }
    const unreadByLabel: Record<string, number> = {}
    for (const { thread } of state.threads.values()) {
        if (thread.unreadCount === 0 || thread.mailbox === 'trash') continue
        for (const label of thread.labels) unreadByLabel[label] = (unreadByLabel[label] ?? 0) + 1
    }
    return {
        ...state.status,
        inboxUnread: inbox.length,
        otherUnread: unread.length - inbox.length,
        unreadByAddress,
        unreadByLabel,
        drafts: state.drafts.size,
        draftChanges: state.status.draftChanges ?? 0,
    }
}

function dataUrlOf(file: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.addEventListener('load', () => resolve(String(reader.result)))
        reader.addEventListener('error', () => reject(reader.error))
        reader.readAsDataURL(file)
    })
}

const FAILED: Body = { kind: 'failed' }

export const demoMailbox = {
    me: async () => copy((await memory()).me),
    health: async () => ({ app: APP_ID, version: WORKER_VERSION, web: null }),
    status: async () => copy(status(await memory())),
    threads: async (query: ThreadListQuery, cursor: string | null) => {
        const all = listed(await memory(), query)
        const start = Number(cursor ?? 0)
        const end = start + PAGE_SIZE
        return copy({
            threads: all.slice(start, end).map((detail) => detail.thread),
            nextCursor: all.length > end ? String(end) : null,
        })
    },
    act: async (request: ThreadActionRequest) => {
        apply(await change(), request)
    },
    emptyTrash: async () => {
        const state = await change()
        const trash = [...state.threads.values()].filter(({ thread }) => thread.mailbox === 'trash')
        for (const { thread } of trash) state.threads.delete(thread.id)
        return { threads: trash.length }
    },
    thread: async (id: ThreadId) =>
        copy((await memory()).threads.get(id) ?? notFound('conversation')),
    body: async (id: MessageId) => copy((await memory()).bodies.get(id) ?? FAILED),
    original: async (id: MessageId) => {
        const response = await fetch(`${RAW_PATH}/${id}.eml`)
        if (response.ok) return new Uint8Array(await response.arrayBuffer())
        const found = parentOf(await memory(), id) ?? notFound('message')
        const { message } = found
        const people = (list: { name: string; address: string }[]) =>
            list.map((person) => `${person.name} <${person.address}>`).join(', ')
        const text = [
            `From: ${people([message.from])}`,
            `To: ${people(message.to)}`,
            `Subject: ${message.subject}`,
            `Date: ${new Date(message.date).toUTCString()}`,
            '',
            textOf((await memory()).bodies.get(id)),
        ].join('\r\n')
        return new TextEncoder().encode(text)
    },

    draftSummaries: async () =>
        [...(await memory()).drafts.values()]
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map((draft) => summaryOf(copy(draft))),
    draft: async (id: DraftId) => copy((await memory()).drafts.get(id) ?? notFound('draft')),
    saveDraft: async (id: DraftId, save: DraftSave) => {
        const state = await memory()
        const current = state.drafts.get(id)
        if ((current?.rev ?? 0) !== save.rev) draftChanged()
        await draftChange()
        const { context } = save.content
        const threadId =
            context.kind === 'new'
                ? null
                : (parentOf(state, context.messageId)?.detail.thread.id ?? null)
        const saved = { rev: (current?.rev ?? 0) + 1, updatedAt: Date.now() }
        const visibility = save.visibility ?? current?.visibility ?? 'personal'
        state.drafts.set(id, {
            id,
            ...saved,
            threadId,
            content: copy(save.content),
            visibility,
            author: { kind: 'me' },
        })
        return saved
    },
    deleteDraft: async (id: DraftId) => {
        const state = await draftChange()
        state.drafts.delete(id)
    },
    send: async (request: SendRequest) => send(await change(), request),
    upload: async (input: { id: UploadId; file: Blob; onProgress: (share: number) => void }) => {
        const inline = await dataUrlOf(input.file)
        uploads.set(input.id, { file: input.file, inline, link: URL.createObjectURL(input.file) })
        input.onProgress(1)
    },
    uploadPath: (id: UploadId) => uploads.get(id)?.inline ?? '',
    uploadImage: async () => new Blob(),
    contacts: async () => copy((await memory()).contacts),
    refusedRecipients: async () => copy((await memory()).refused),
    settings: async () => copy((await memory()).settings),
    saveAddress: async (address: string, patch: AddressPatch) => {
        const state = await change()
        const names = without(state.settings.names, address)
        const signatures = without(state.settings.signatures, address)
        state.settings = {
            ...state.settings,
            names: patch.name ? { ...names, [address]: patch.name } : names,
            signatures: patch.signature
                ? { ...signatures, [address]: patch.signature }
                : signatures,
        }
        return copy(state.settings)
    },
    rename: async (name: string) => {
        const state = await change()
        state.me.name = name
    },
    chooseUsername: async (username: string) => {
        const state = await change()
        state.me.username = username
    },
    changePassword: async (_change: PasswordChange) => notInDemo(),

    labels: async () => copy((await memory()).labels),
    createLabel: async (input: LabelInput) => {
        const state = await change()
        const label = { id: labelIdSchema.parse(nextId(state)), ...input }
        state.labels.push(label)
        return copy(label)
    },
    updateLabel: async (id: LabelId, patch: LabelPatch) => {
        const label = (await change()).labels.find((each) => each.id === id) ?? notFound('label')
        Object.assign(label, patch)
        return copy(label)
    },
    deleteLabel: async (id: LabelId) => {
        const state = await change()
        state.labels = state.labels.filter((label) => label.id !== id)
        for (const { thread } of state.threads.values()) {
            thread.labels = thread.labels.filter((label) => label !== id)
        }
    },

    addAddress: async (request: AddressCreate) => {
        const parsed = addressCreateSchema.safeParse(request)
        if (!parsed.success) {
            throw new MailError({
                status: 400,
                code: 'invalid_request',
                message: `${request.address} is not an address`,
            })
        }
        const state = await change()
        const address = baseAddress(parsed.data.address)
        const domain = address.slice(address.lastIndexOf('@') + 1)
        if (!state.mailbox.domains.includes(domain)) {
            throw new MailError({
                status: 400,
                code: 'domain_unknown',
                message: `${domain} does not send its mail here`,
            })
        }
        if (!hasAddress(state, address)) {
            state.me.addresses = [...state.me.addresses, address].sort()
            if (!state.settings.signatures[address]) {
                state.settings.signatures = {
                    ...state.settings.signatures,
                    [address]: SIGNATURE_LINE,
                }
            }
        }
        return copy(state.me.addresses)
    },
    removeAddress: async (address: string) => {
        const state = await change()
        const base = baseAddress(address)
        if (!hasAddress(state, base)) notFound('address')
        state.me.addresses = state.me.addresses.filter((each) => each !== base)
        state.settings.names = without(state.settings.names, base)
        state.settings.signatures = without(state.settings.signatures, base)
        state.settings.forwardCopies = without(state.settings.forwardCopies, base)
        for (const person of state.people) {
            person.addresses = person.addresses.filter((each) => each !== base)
        }
        return copy(state.me.addresses)
    },
    mailboxSettings: async () => copy((await memory()).mailbox),
    changeMailbox: async (patch: MailboxPatch) => {
        const state = await change()
        state.mailbox = {
            domains: patch.domains ?? state.mailbox.domains,
            otherMail: patch.otherMail ?? state.mailbox.otherMail,
        }
        return copy(state.mailbox)
    },
    upgrade: async () => ({ available: false }),
    copies: async () => copiesOf((await memory()).settings.forwardCopies),
    setCopy: async (key: string, request: CopyRequest) => {
        const state = await change()
        state.settings.forwardCopies = {
            ...state.settings.forwardCopies,
            [key]: request.to.trim().toLowerCase(),
        }
        return copiesOf(state.settings.forwardCopies)
    },
    removeCopy: async (key: string) => {
        const state = await change()
        state.settings.forwardCopies = without(state.settings.forwardCopies, key)
        return copiesOf(state.settings.forwardCopies)
    },

    devices: async () => copy((await memory()).devices),
    removeDevice: async (id: DeviceId) => {
        const state = await change()
        state.devices = state.devices.filter((device) => device.id !== id)
    },
    people: async () => copy((await memory()).people),
    addPerson: async (person: UserCreate) => {
        const state = await change()
        const user = {
            id: userIdSchema.parse(randomText(22)),
            name: person.name,
            role: person.role,
            addresses: person.addresses,
            username: person.username,
            hasPassword: person.password !== undefined,
            devices: 0,
            createdAt: Date.now(),
        }
        state.people.push(user)
        return copy(user)
    },
    changePerson: async (id: UserId, patch: UserPatch) => {
        const user = (await change()).people.find((each) => each.id === id) ?? notFound('person')
        Object.assign(user, patch)
    },
    removePerson: async (id: UserId) => {
        const state = await change()
        state.people = state.people.filter((user) => user.id !== id)
    },
    resetPassword: async (id: UserId, password: NewPassword | null) => {
        const user = (await change()).people.find((each) => each.id === id) ?? notFound('person')
        user.hasPassword = password !== null
    },
    makeCode: async (_request: CodeRequest) => ({
        code: randomText(16),
        expiresAt: Date.now() + CODE_MS,
    }),

    webhooks: async () => copy((await memory()).webhooks),
    addWebhook: async (input: WebhookInput) => {
        const state = await change()
        const webhook = {
            id: webhookIdSchema.parse(nextId(state)),
            ...input,
            secret: `whsec_${randomText(32)}`,
            enabled: true,
            disabledReason: null,
            createdAt: Date.now(),
            deliveries: [],
        }
        state.webhooks.push(webhook)
        return copy(webhook)
    },
    changeWebhook: async (id: WebhookId, patch: WebhookPatch) => {
        const webhook =
            (await change()).webhooks.find((each) => each.id === id) ?? notFound('webhook')
        Object.assign(webhook, patch)
        return copy(webhook)
    },
    removeWebhook: async (id: WebhookId) => {
        const state = await change()
        state.webhooks = state.webhooks.filter((webhook) => webhook.id !== id)
    },
    testWebhook: async (id: WebhookId) => {
        const webhook =
            (await change()).webhooks.find((each) => each.id === id) ?? notFound('webhook')
        const now = Date.now()
        const delivery: WebhookDelivery = {
            id: `msg_${randomText(24)}`,
            type: 'webhook.test',
            createdAt: now,
            state: 'failed',
            attempts: 1,
            nextAttemptAt: null,
            lastAttemptAt: now,
            lastStatus: null,
            lastAnswer: 'The demo sends nothing.',
        }
        webhook.deliveries.unshift(delivery)
        return copy(delivery)
    },

    signInWithCode: async (_code: string, _device: ThisDevice) => notInDemo(),
    passwordParams: async (_username: string) => notInDemo(),
    logIn: async (_input: { username: string; key: string; device: ThisDevice }) => notInDemo(),
    signOut: async () => {},
    startPairing: async (_device: ThisDevice) => notInDemo(),
    claimPairing: async (_secret: string) => notInDemo(),
    pairing: async (_code: string) => notInDemo(),
    approvePairing: async (_code: string) => notInDemo(),
} satisfies Mailbox
