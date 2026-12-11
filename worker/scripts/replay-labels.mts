import type * as z from 'zod/mini'
import {
    type ApiErrorCode,
    apiErrorSchema,
    codeResultSchema,
    enrollResultSchema,
    labelListSchema,
    labelSchema,
    sessionResultSchema,
    statusSchema,
    threadDetailSchema,
    threadPageSchema,
    userSchema,
} from '../shared/contract.ts'
import { startWorker } from './local-worker.mts'
import {
    type Answer,
    addAddresses,
    bearer,
    type Client,
    check,
    client,
    deleteWelcome,
    deliver,
    finish,
    waitFor,
} from './replay-kit.mts'

const ME = 'me@example.test'
const SHOP = 'shop@example.test'

const worker = await startWorker()
const BASE = worker.base
const anonymous = client(BASE)

function parsed<T>(schema: z.ZodMiniType<T>, answer: Answer) {
    const result = schema.safeParse(answer.body)
    return result.success ? result.data : null
}

function refused(answer: Answer, status: number, code: ApiErrorCode) {
    return answer.status === status && parsed(apiErrorSchema, answer)?.error.code === code
}

async function threadsOf(as: Client, query = 'view=inbox') {
    return parsed(threadPageSchema, await as.get(`/v1/threads?${query}`))?.threads ?? []
}

async function subjectsOf(as: Client, query: string) {
    return (await threadsOf(as, query)).map((thread) => thread.subject).toSorted()
}

async function labelsOf(as: Client) {
    return parsed(labelListSchema, await as.get('/v1/labels'))?.labels ?? []
}

async function statusOf(as: Client) {
    const status = parsed(statusSchema, await as.get('/v1/status'))
    if (!status) throw new Error('No status')
    return status
}

async function act(as: Client, body: { ids: string[]; action: string; label?: string }) {
    return (await as.post('/v1/threads/actions', body)).status
}

async function main() {
    const enrolled = parsed(
        enrollResultSchema,
        await anonymous.post(
            '/v1/devices',
            { name: 'Owner phone', platform: 'ios' },
            bearer(worker.enrollSecret)
        )
    )
    if (!enrolled) throw new Error('The owner could not enroll')
    const owner = client(BASE, bearer(enrolled.token))
    await addAddresses(owner, [ME, SHOP])
    await deleteWelcome(owner)

    await deliver(BASE, { from: 'Alice <alice@sender.test>', to: ME, subject: 'For me' })
    await deliver(BASE, { from: 'Bob <bob@sender.test>', to: SHOP, subject: 'For the shop' })
    await waitFor(async () => (await threadsOf(owner)).length === 2)
    const threads = await threadsOf(owner)
    const mine = threads.find((thread) => thread.subject === 'For me')
    const shop = threads.find((thread) => thread.subject === 'For the shop')
    if (!(mine && shop)) throw new Error('The mail did not arrive')

    const created = parsed(
        userSchema,
        await owner.post('/v1/people', {
            name: 'Sam',
            username: 'sam',
            role: 'member',
            addresses: [SHOP],
        })
    )
    if (!created) throw new Error('The member was not created')
    const invite = await owner.post('/v1/codes', { kind: 'invite', userId: created.id })
    const joined = parsed(
        sessionResultSchema,
        await anonymous.post('/v1/session', {
            code: parsed(codeResultSchema, invite)?.code ?? '',
            name: 'Sam laptop',
            platform: 'web',
            mode: 'token',
        })
    )
    if (!joined?.token) throw new Error('The member could not join')
    const member = client(BASE, bearer(joined.token))

    check('a person starts without labels', (await labelsOf(owner)).length === 0)
    check(
        'old summaries read as having no labels',
        threads.every((thread) => thread.labels.length === 0),
        threads.map((thread) => thread.labels)
    )

    const changesBefore = (await statusOf(owner)).changes
    const madeWork = await owner.post('/v1/labels', { name: '  Work  ', color: 'blue' })
    const work = parsed(labelSchema, madeWork)
    check(
        'a new label has its name without spaces around it, and its color',
        madeWork.status === 201 && work?.name === 'Work' && work.color === 'blue',
        madeWork
    )
    if (!work) throw new Error('No label')
    check('a new label counts as a change', (await statusOf(owner)).changes > changesBefore)
    check(
        'a name is the same in other capitals',
        refused(await owner.post('/v1/labels', { name: 'WORK', color: 'red' }), 409, 'label_exists')
    )
    check(
        'a label needs a name',
        refused(
            await owner.post('/v1/labels', { name: '   ', color: 'red' }),
            400,
            'invalid_request'
        )
    )
    check(
        'a label has one of the colors',
        refused(
            await owner.post('/v1/labels', { name: 'Pink', color: 'pink' }),
            400,
            'invalid_request'
        )
    )
    for (const name of ['receipts', 'Item 10', 'Item 9', 'Café']) {
        // biome-ignore lint/performance/noAwaitInLoops: one label after another
        await owner.post('/v1/labels', { name, color: 'gray' })
    }
    check(
        'labels come in the order of their names',
        JSON.stringify((await labelsOf(owner)).map((label) => label.name)) ===
            JSON.stringify(['Café', 'Item 9', 'Item 10', 'receipts', 'Work']),
        (await labelsOf(owner)).map((label) => label.name)
    )
    check(
        'a name with an accent is another name',
        (await owner.post('/v1/labels', { name: 'Cafe', color: 'gray' })).status === 201
    )

    check(
        'a label goes on conversations',
        (await act(owner, { ids: [mine.id, shop.id], action: 'label', label: work.id })) === 204
    )
    const labeled = await threadsOf(owner)
    check(
        'their summaries carry it',
        labeled.every((thread) => JSON.stringify(thread.labels) === JSON.stringify([work.id])),
        labeled.map((thread) => thread.labels)
    )
    const detail = parsed(threadDetailSchema, await owner.get(`/v1/threads/${mine.id}`))
    check(
        'and the open conversation too',
        detail?.thread.labels[0] === work.id,
        detail?.thread.labels
    )
    const found = parsed(threadPageSchema, await owner.get('/v1/search?q=for'))
    check(
        'and the search results',
        found?.threads.length === 2 &&
            found.threads.every((thread) => thread.labels[0] === work.id),
        found?.threads.map((thread) => thread.labels)
    )
    await act(owner, { ids: [mine.id], action: 'label', label: work.id })
    check(
        'a label goes on a conversation once',
        (await threadsOf(owner)).every((thread) => thread.labels.length === 1)
    )
    check(
        "the label's list holds its conversations",
        JSON.stringify(await subjectsOf(owner, `label=${work.id}`)) ===
            JSON.stringify(['For me', 'For the shop'])
    )
    check(
        'the status counts the unread conversations with each label',
        (await statusOf(owner)).unreadByLabel[work.id] === 2,
        (await statusOf(owner)).unreadByLabel
    )
    await act(owner, { ids: [mine.id], action: 'read' })
    check(
        'a read conversation leaves the count',
        (await statusOf(owner)).unreadByLabel[work.id] === 1
    )

    await act(owner, { ids: [shop.id], action: 'trash' })
    check(
        "the label's list and count leave out the trash",
        JSON.stringify(await subjectsOf(owner, `label=${work.id}`)) ===
            JSON.stringify(['For me']) &&
            (await statusOf(owner)).unreadByLabel[work.id] === undefined
    )
    await act(owner, { ids: [shop.id], action: 'archive' })
    check(
        'an archived conversation stays in it',
        (await subjectsOf(owner, `label=${work.id}`)).length === 2
    )
    await act(owner, { ids: [shop.id], action: 'inbox' })

    check("a member does not see the owner's labels", (await labelsOf(member)).length === 0)
    const memberShop = (await threadsOf(member)).find((thread) => thread.id === shop.id)
    check(
        "nor the owner's labels on a shared conversation",
        memberShop?.labels.length === 0,
        memberShop?.labels
    )
    check(
        "nor the list of the owner's label",
        refused(await member.get(`/v1/threads?label=${work.id}`), 404, 'not_found')
    )
    check(
        "a member cannot use the owner's label",
        (await act(member, { ids: [shop.id], action: 'unlabel', label: work.id })) === 404 &&
            (await threadsOf(owner)).find((thread) => thread.id === shop.id)?.labels[0] === work.id
    )
    check(
        'nor rename or delete it',
        refused(await member.patch(`/v1/labels/${work.id}`, { name: 'Mine' }), 404, 'not_found') &&
            refused(await member.delete(`/v1/labels/${work.id}`), 404, 'not_found')
    )
    const memberWork = parsed(
        labelSchema,
        await member.post('/v1/labels', { name: 'Work', color: 'green' })
    )
    check(
        'two people may each have a label of the same name',
        memberWork !== null && memberWork.id !== work.id
    )
    if (!memberWork) throw new Error('No label for the member')
    await act(member, { ids: [shop.id], action: 'label', label: memberWork.id })
    const shared = {
        owner: (await threadsOf(owner)).find((thread) => thread.id === shop.id)?.labels,
        member: (await threadsOf(member)).find((thread) => thread.id === shop.id)?.labels,
    }
    check(
        'on a shared conversation, each sees only their own label',
        JSON.stringify(shared) === JSON.stringify({ owner: [work.id], member: [memberWork.id] }),
        shared
    )
    check(
        'and only their own count',
        JSON.stringify((await statusOf(member)).unreadByLabel) ===
            JSON.stringify({ [memberWork.id]: 1 }),
        (await statusOf(member)).unreadByLabel
    )
    check(
        "a member's label never shows mail of another address",
        (await act(member, { ids: [mine.id], action: 'label', label: memberWork.id })) === 204 &&
            JSON.stringify(await subjectsOf(member, `label=${memberWork.id}`)) ===
                JSON.stringify(['For the shop'])
    )

    await act(owner, { ids: [mine.id], action: 'unlabel', label: work.id })
    check(
        'a label comes off a conversation',
        JSON.stringify(await subjectsOf(owner, `label=${work.id}`)) ===
            JSON.stringify(['For the shop'])
    )
    const renamed = await owner.patch(`/v1/labels/${work.id}`, {
        name: 'Projects',
        color: 'purple',
    })
    check(
        'a label is renamed and colored again, and keeps its id',
        renamed.status === 200 &&
            JSON.stringify(parsed(labelSchema, renamed)) ===
                JSON.stringify({ id: work.id, name: 'Projects', color: 'purple' }),
        renamed.body
    )
    check(
        'a label keeps its own name in other capitals',
        (await owner.patch(`/v1/labels/${work.id}`, { name: 'PROJECTS' })).status === 200
    )
    check(
        "a label cannot take another label's name",
        refused(
            await owner.patch(`/v1/labels/${work.id}`, { name: 'Receipts' }),
            409,
            'label_exists'
        )
    )
    check(
        'a label that does not exist cannot be used',
        (await act(owner, { ids: [mine.id], action: 'label', label: '999999' })) === 404
    )
    check('a label is deleted', (await owner.delete(`/v1/labels/${work.id}`)).status === 204)
    check(
        'its list is gone',
        refused(await owner.get(`/v1/threads?label=${work.id}`), 404, 'not_found')
    )
    check(
        'and no conversation carries it',
        (await threadsOf(owner)).every((thread) => !thread.labels.includes(work.id))
    )
    check(
        "the member's label stays on the shared conversation",
        (await threadsOf(member)).find((thread) => thread.id === shop.id)?.labels[0] ===
            memberWork.id
    )
    check(
        'a deleted label cannot be deleted again',
        refused(await owner.delete(`/v1/labels/${work.id}`), 404, 'not_found')
    )
}

try {
    await main()
} finally {
    worker.stop()
}
finish()
