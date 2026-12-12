import {
    attachmentIdSchema,
    type Draft,
    type DraftAuthor,
    type DraftContent,
    type DraftFile,
    type DraftId,
    type DraftVisibility,
    draftAuthorSchema,
    draftContentSchema,
    draftIdSchema,
    draftSchema,
    draftVisibilitySchema,
    estimatedMessageBytes,
    MAX_ATTACHMENTS,
    MAX_MESSAGE_BYTES,
    threadIdSchema,
    type UploadId,
    type UserId,
    uploadIdSchema,
    userIdSchema,
} from '@flaremail/worker/contract'
import { useEffect } from 'react'
import * as z from 'zod/mini'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { tabStorage } from '#ui/lib/storage.ts'
import { showToast } from '#ui/toast.ts'
import { keptFor } from '@/hosted/accounts.ts'
import { MailError, mailbox, problemOf } from '@/lib/connection.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'

const SAVE_AFTER_MS = 2500
const RETRY_AFTER_MS = 15_000

const placeSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('window'), minimized: z.boolean() }),
    z.object({ kind: z.literal('reply'), threadId: threadIdSchema }),
])

const saveSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('saved') }),
    z.object({ kind: z.literal('unsaved') }),
    z.object({ kind: z.literal('failed'), problem: z.string() }),
])

const stateSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('editing'), save: saveSchema }),
    z.object({ kind: z.literal('conflict'), theirs: z.nullable(draftSchema) }),
    z.object({ kind: z.literal('sending'), save: saveSchema }),
    z.object({ kind: z.literal('closing'), save: saveSchema }),
    z.object({ kind: z.literal('discarding') }),
])

export const RECIPIENT_FIELDS = ['to', 'cc', 'bcc'] as const
export type RecipientFieldName = (typeof RECIPIENT_FIELDS)[number]

const composerSchema = z.object({
    id: draftIdSchema,
    rev: z.number(),
    content: draftContentSchema,
    visibility: draftVisibilitySchema,
    author: draftAuthorSchema,
    place: placeSchema,
    state: stateSchema,
    problem: z.nullable(z.object({ message: z.string(), refused: z.array(z.string()) })),
    typing: z.object({ to: z.string(), cc: z.string(), bcc: z.string() }),
    version: z.number(),
    originals: z.array(
        z.object({
            id: attachmentIdSchema,
            filename: z.string(),
            mimeType: z.string(),
            size: z.number(),
        })
    ),
})

export type Place = z.infer<typeof placeSchema>
export type Composer = z.infer<typeof composerSchema>
export type SendProblem = NonNullable<Composer['problem']>
export type Original = Composer['originals'][number]
type Save = z.infer<typeof saveSchema>
type ComposerState = z.infer<typeof stateSchema>

const SAVED: Save = { kind: 'saved' }
const UNSAVED: Save = { kind: 'unsaved' }
const NOT_TYPING: Composer['typing'] = { to: '', cc: '', bcc: '' }

let claimed: UserId | null = null

const storedSchema = z.object({
    person: z.nullable(userIdSchema),
    composers: z.array(composerSchema),
})

interface ComposeState {
    person: UserId | null
    composers: readonly Composer[]
}

export const useComposers = create<ComposeState>()(
    persist((): ComposeState => ({ person: null, composers: [] }), {
        name: keptFor('fmail:v1:composers'),
        storage: createJSONStorage(() => tabStorage),
        version: 1,
        skipHydration: true,
        merge: (stored): ComposeState => {
            const parsed = storedSchema.safeParse(stored)
            if (!parsed.success || parsed.data.person !== claimed) {
                return { person: claimed, composers: [] }
            }
            return {
                person: claimed,
                composers: parsed.data.composers.map((composer) =>
                    composer.state.kind === 'sending'
                        ? { ...composer, state: { kind: 'editing', save: composer.state.save } }
                        : composer
                ),
            }
        },
    })
)

export interface Upload {
    id: UploadId
    composer: DraftId
    filename: string
    mimeType: string
    size: number
    inline: boolean
    progress: number
    problem: string | null
}

export const useUploads = create<{ uploads: readonly Upload[] }>(() => ({ uploads: [] }))

export function composerOf(id: DraftId) {
    return useComposers.getState().composers.find((composer) => composer.id === id)
}

export function update(id: DraftId, change: (composer: Composer) => Composer) {
    useComposers.setState((state) => ({
        composers: state.composers.map((composer) =>
            composer.id === id ? change(composer) : composer
        ),
    }))
}

export const isShown = (composer: Composer) =>
    composer.state.kind === 'editing' || composer.state.kind === 'conflict'

const saveOf = (state: ComposerState) => ('save' in state ? state.save : null)

function withSave(state: ComposerState, save: Save): ComposerState {
    return 'save' in state ? { ...state, save } : state
}

function newDraftId() {
    return draftIdSchema.parse(crypto.randomUUID())
}

export function openComposer(input: {
    id?: DraftId
    rev?: number
    visibility?: DraftVisibility
    author?: DraftAuthor
    content: DraftContent
    place: Place
    originals?: readonly Original[]
}) {
    const id = input.id ?? newDraftId()
    if (composerOf(id)) {
        update(id, (composer) => ({ ...composer, place: input.place }))
        return id
    }
    const composer: Composer = {
        id,
        rev: input.rev ?? 0,
        content: input.content,
        visibility: input.visibility ?? 'personal',
        author: input.author ?? { kind: 'me' },
        place: input.place,
        state: { kind: 'editing', save: SAVED },
        problem: null,
        typing: NOT_TYPING,
        version: 0,
        originals: [...(input.originals ?? [])],
    }
    useComposers.setState((state) => ({ composers: [...state.composers, composer] }))
    return id
}

export function placeComposer(id: DraftId, place: Place) {
    update(id, (composer) => ({ ...composer, place }))
}

export function removeComposer(id: DraftId) {
    stopSaving(id)
    useComposers.setState((state) => ({
        composers: state.composers.filter((composer) => composer.id !== id),
    }))
    useUploads.setState((state) => ({
        uploads: state.uploads.filter((upload) => upload.composer !== id),
    }))
}

function referenced(files: readonly DraftFile[], html: string | null) {
    return files.filter((file) => !file.inline || (html?.includes(`cid:${file.id}`) ?? false))
}

export function changeContent(id: DraftId, change: Partial<DraftContent>) {
    update(id, (composer) => {
        const content = { ...composer.content, ...change }
        return {
            ...composer,
            content: { ...content, files: referenced(content.files, content.html) },
            state: withSave(composer.state, UNSAVED),
        }
    })
    scheduleSave(id)
}

export function replaceContent(id: DraftId, change: Partial<DraftContent>) {
    changeContent(id, change)
    update(id, (composer) => ({ ...composer, version: composer.version + 1 }))
}

export function changeTyping(id: DraftId, field: RecipientFieldName, text: string) {
    update(id, (composer) => ({ ...composer, typing: { ...composer.typing, [field]: text } }))
}

export function changeVisibility(id: DraftId, visibility: DraftVisibility) {
    update(id, (composer) => ({
        ...composer,
        visibility,
        state: withSave(composer.state, UNSAVED),
    }))
    saveNow(id)
}

const queues = new Map<DraftId, Promise<void>>()
const timers = new Map<DraftId, ReturnType<typeof setTimeout>>()
const waitingSaves = new Map<DraftId, Promise<void>>()

export function queued(id: DraftId, operation: () => Promise<void>) {
    const done = (queues.get(id) ?? Promise.resolve()).then(operation)
    const settled = done.catch(() => undefined)
    queues.set(id, settled)
    settled.then(() => {
        if (queues.get(id) === settled) queues.delete(id)
    })
    return done
}

function stopSaving(id: DraftId) {
    clearTimeout(timers.get(id))
    timers.delete(id)
}

function scheduleSave(id: DraftId, after = SAVE_AFTER_MS) {
    stopSaving(id)
    timers.set(
        id,
        setTimeout(() => saveNow(id), after)
    )
}

export function saveNow(id: DraftId) {
    stopSaving(id)
    const waiting = waitingSaves.get(id)
    if (waiting) return waiting
    const save = queued(id, () => {
        waitingSaves.delete(id)
        return saveOnce(id)
    })
    waitingSaves.set(id, save)
    return save
}

function sameDraft(theirs: Draft, mine: { content: DraftContent; visibility: DraftVisibility }) {
    const text = (content: DraftContent) => JSON.stringify(draftContentSchema.parse(content))
    return theirs.visibility === mine.visibility && text(theirs.content) === text(mine.content)
}

export function toConflict(id: DraftId, theirs: Draft | null) {
    const before = composerOf(id)?.state.kind
    update(id, (composer) => ({
        ...composer,
        state: { kind: 'conflict', theirs },
        place: isShown(composer) ? composer.place : { kind: 'window', minimized: false },
    }))
    if (before === 'sending') {
        showToast('The message was not sent. This draft changed on another device.')
    }
}

async function saveOnce(id: DraftId) {
    const composer = composerOf(id)
    const save = composer ? saveOf(composer.state) : null
    if (!composer || !save || save.kind === 'saved') return
    const { rev, content, visibility } = composer
    try {
        const saved = await mailbox.saveDraft(id, { rev, content, visibility })
        update(id, (current) => ({
            ...current,
            rev: saved.rev,
            state:
                current.content === content && current.visibility === visibility
                    ? withSave(current.state, SAVED)
                    : current.state,
        }))
        queryClient.invalidateQueries({ queryKey: mailKeys.drafts })
    } catch (error) {
        if (
            error instanceof MailError &&
            (error.code === 'draft_changed' || error.code === 'not_found')
        ) {
            const theirs = await mailbox.draft(id).catch(() => null)
            if (theirs && sameDraft(theirs, { content, visibility })) {
                update(id, (current) => ({
                    ...current,
                    rev: theirs.rev,
                    state:
                        current.content === content
                            ? withSave(current.state, SAVED)
                            : current.state,
                }))
                return
            }
            toConflict(id, theirs)
            return
        }
        const problem = error instanceof Error ? problemOf(error) : String(error)
        update(id, (current) => ({
            ...current,
            state: withSave(current.state, { kind: 'failed', problem }),
        }))
        scheduleSave(id, RETRY_AFTER_MS)
    }
}

export function keepMine(id: DraftId) {
    const composer = composerOf(id)
    if (composer?.state.kind !== 'conflict') return
    const { theirs } = composer.state
    if (theirs) {
        update(id, (current) => ({
            ...current,
            rev: theirs.rev,
            state: { kind: 'editing', save: UNSAVED },
        }))
        saveNow(id)
        return
    }
    const fresh = newDraftId()
    update(id, (current) => ({
        ...current,
        id: fresh,
        rev: 0,
        author: { kind: 'me' },
        state: { kind: 'editing', save: UNSAVED },
    }))
    saveNow(fresh)
}

export function takeTheirs(id: DraftId) {
    const composer = composerOf(id)
    if (composer?.state.kind !== 'conflict' || !composer.state.theirs) return
    const { theirs } = composer.state
    update(id, (current) => ({
        ...current,
        rev: theirs.rev,
        content: theirs.content,
        visibility: theirs.visibility,
        author: theirs.author,
        state: { kind: 'editing', save: SAVED },
        version: current.version + 1,
    }))
}

function comeBack(id: DraftId, problem: string) {
    update(id, (composer) => ({
        ...composer,
        state: { kind: 'editing', save: saveOf(composer.state) ?? UNSAVED },
        place: { kind: 'window', minimized: false },
    }))
    showToast(problem)
}

function uploadsArrive(id: DraftId) {
    const outcome = (uploads: readonly Upload[]) => {
        const own = uploads.filter((upload) => upload.composer === id)
        if (own.some((upload) => upload.problem !== null)) return false
        return own.length === 0 ? true : null
    }
    return new Promise<boolean>((resolve) => {
        const now = outcome(useUploads.getState().uploads)
        if (now !== null) {
            resolve(now)
            return
        }
        const stop = useUploads.subscribe((state) => {
            const later = outcome(state.uploads)
            if (later === null) return
            stop()
            resolve(later)
        })
    })
}

export function closeComposer(id: DraftId) {
    const composer = composerOf(id)
    if (composer?.state.kind === 'conflict') {
        showToast('Choose which version of the draft to keep first.')
        return
    }
    if (composer?.state.kind !== 'editing') return
    const { save } = composer.state
    update(id, (current) => ({ ...current, state: { kind: 'closing', save } }))
    finishClose(id)
}

async function finishClose(id: DraftId) {
    if (!(await uploadsArrive(id))) {
        comeBack(id, 'A file did not upload. Remove it, or attach it again.')
        return
    }
    await saveNow(id)
    const composer = composerOf(id)
    if (composer?.state.kind !== 'closing') return
    const { save } = composer.state
    if (save.kind === 'saved') {
        removeComposer(id)
        return
    }
    comeBack(
        id,
        `The draft could not be saved. ${save.kind === 'failed' ? save.problem : ''}`.trim()
    )
}

export function discardComposer(id: DraftId) {
    const composer = composerOf(id)
    if (!composer || !isShown(composer)) return
    stopSaving(id)
    update(id, (current) => ({ ...current, state: { kind: 'discarding' } }))
    finishDiscard(id)
}

function finishDiscard(id: DraftId) {
    return queued(id, async () => {
        const composer = composerOf(id)
        if (composer?.state.kind !== 'discarding') return
        try {
            if (composer.rev > 0) await mailbox.deleteDraft(id)
        } catch (error) {
            if (!(error instanceof MailError && error.code === 'not_found')) {
                comeBack(
                    id,
                    `Could not discard the draft. ${error instanceof Error ? problemOf(error) : ''}`
                )
                saveNow(id)
                return
            }
        }
        removeComposer(id)
        queryClient.invalidateQueries({ queryKey: mailKeys.drafts })
        showToast('Draft discarded.')
    })
}

function roomFor(composer: Composer, size: number) {
    const uploads = useUploads
        .getState()
        .uploads.filter((upload) => upload.composer === composer.id && upload.problem === null)
    const { context, files, html, text } = composer.content
    const kept = context.kind === 'forward' ? context.attachmentIds : []
    const originals = composer.originals.filter((original) => kept.includes(original.id))
    if (files.length + uploads.length + originals.length >= MAX_ATTACHMENTS) {
        return `A message can have at most ${MAX_ATTACHMENTS} files.`
    }
    const sizes = [
        ...files.map((file) => file.size),
        ...uploads.map((upload) => upload.size),
        ...originals.map((original) => original.size),
        size,
    ]
    const textBytes = new Blob([text, html ?? '']).size
    if (estimatedMessageBytes(textBytes, sizes) > MAX_MESSAGE_BYTES) {
        return 'Sent mail can be at most 25 MB, and files grow by about a third when they are sent.'
    }
    if (size === 0) return 'This file is empty.'
    return null
}

function changeUpload(id: UploadId, change: Partial<Upload>) {
    useUploads.setState((state) => ({
        uploads: state.uploads.map((upload) =>
            upload.id === id ? { ...upload, ...change } : upload
        ),
    }))
}

export function forgetUpload(id: UploadId) {
    useUploads.setState((state) => ({
        uploads: state.uploads.filter((upload) => upload.id !== id),
    }))
}

type Attached = { kind: 'started'; id: UploadId } | { kind: 'refused'; problem: string }

export function attach(input: { composer: DraftId; file: File; inline: boolean }): Attached {
    const composer = composerOf(input.composer)
    if (!composer) return { kind: 'refused', problem: 'This draft is closed.' }
    const problem = roomFor(composer, input.file.size)
    if (problem) return { kind: 'refused', problem }
    const id = uploadIdSchema.parse(crypto.randomUUID())
    const file: DraftFile = {
        id,
        filename: input.file.name || (input.inline ? 'image.png' : 'file'),
        mimeType: input.file.type || 'application/octet-stream',
        size: input.file.size,
        inline: input.inline,
    }
    useUploads.setState((state) => ({
        uploads: [
            ...state.uploads,
            { ...file, composer: input.composer, progress: 0, problem: null },
        ],
    }))
    mailbox
        .upload({ id, file: input.file, onProgress: (progress) => changeUpload(id, { progress }) })
        .then(() => {
            const kept = useUploads.getState().uploads.some((upload) => upload.id === id)
            const current = composerOf(input.composer)
            if (kept && current)
                changeContent(input.composer, { files: [...current.content.files, file] })
            forgetUpload(id)
        })
        .catch((error: unknown) =>
            changeUpload(id, { problem: error instanceof Error ? problemOf(error) : String(error) })
        )
    return { kind: 'started', id }
}

export function attachFiles(composer: DraftId, list: FileList | null) {
    for (const file of list ?? []) {
        const started = attach({ composer, file, inline: false })
        if (started.kind === 'refused') showToast(`${file.name}: ${started.problem}`)
    }
}

function askBeforeLeaving(event: BeforeUnloadEvent) {
    const unsaved = useComposers
        .getState()
        .composers.some(
            (composer) =>
                saveOf(composer.state)?.kind !== 'saved' || composer.state.kind === 'sending'
        )
    if (unsaved || useUploads.getState().uploads.length > 0) event.preventDefault()
}

async function claimComposers(person: UserId) {
    if (claimed === person) return
    claimed = person
    await useComposers.persist.rehydrate()
    useComposers.setState({ person })
    for (const composer of useComposers.getState().composers) {
        switch (composer.state.kind) {
            case 'editing':
                if (composer.state.save.kind !== 'saved') saveNow(composer.id)
                break
            case 'closing':
                finishClose(composer.id)
                break
            case 'discarding':
                finishDiscard(composer.id)
                break
            case 'conflict':
            case 'sending':
                break
            default: {
                const exhaustive: never = composer.state
                return exhaustive
            }
        }
    }
}

export function useComposersOf(person: UserId) {
    useEffect(() => {
        claimComposers(person)
    }, [person])
    useEffect(() => {
        addEventListener('beforeunload', askBeforeLeaving)
        return () => removeEventListener('beforeunload', askBeforeLeaving)
    }, [])
}

export async function saveComposers() {
    await Promise.allSettled(
        useComposers.getState().composers.map((composer) => saveNow(composer.id))
    )
}

export function forgetComposers() {
    for (const composer of useComposers.getState().composers) stopSaving(composer.id)
    claimed = null
    useComposers.setState({ person: null, composers: [] })
    useUploads.setState({ uploads: [] })
}
