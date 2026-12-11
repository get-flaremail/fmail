import { randomUUID } from 'node:crypto'
import type * as z from 'zod/mini'
import {
    codeResultSchema,
    enrollResultSchema,
    labelSchema,
    sendResultSchema,
    sessionResultSchema,
    threadPageSchema,
    userSchema,
} from '../shared/contract.ts'
import * as search from '../shared/search.ts'
import { startReplayWorker } from './local-worker.mts'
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
    setClock,
    waitFor,
} from './replay-kit.mts'

const ME = 'me@example.test'
const SHOP = 'shop@example.test'
const DAY = 24 * 60 * 60 * 1000
const ALL = ['Invoice for December', 'Lunch plans', 'Order shipped', 'Quarterly numbers']
const LABEL_NAMES = [
    'Receipts (2025)',
    'Say "hi"',
    'Two  spaces',
    '📌',
    'Work',
    'Side projects',
    'a\\b',
    'C:\\temp\\',
    '"Quoted"',
    '(Open',
    'Close)',
    'label:x',
    '-minus',
    'Ｆｕｌｌ ｗｉｄｔｈ',
    '領収書（2025）',
    'ℹ️',
    'Tab\there',
    'x'.repeat(80),
]

const worker = await startReplayWorker('replay-search')
const BASE = worker.base
const anonymous = client(BASE)

function parsed<T>(schema: z.ZodMiniType<T>, answer: Answer) {
    const result = schema.safeParse(answer.body)
    return result.success ? result.data : null
}

async function found(as: Client, query: string, zone = 'UTC') {
    const answer = await as.get(
        `/v1/search?q=${encodeURIComponent(query)}&zone=${encodeURIComponent(zone)}`
    )
    return (parsed(threadPageSchema, answer)?.threads ?? [])
        .map((thread) => thread.subject)
        .toSorted()
}

function finds(name: string, seen: readonly string[], expected: readonly string[]) {
    check(name, JSON.stringify(seen) === JSON.stringify(expected.toSorted()), seen)
}

function dayIn(zone: string, time: number) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    })
        .format(time)
        .replaceAll('-', '/')
}

async function threadsIn(as: Client, view: string) {
    return parsed(threadPageSchema, await as.get(`/v1/threads?view=${view}`))?.threads ?? []
}

async function searchPage(as: Client, query: string, cursor: string | null = null) {
    const answer = await as.get(
        `/v1/search?q=${encodeURIComponent(query)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    )
    const page = parsed(threadPageSchema, answer)
    return {
        ids: page?.threads.map((thread) => thread.id) ?? [],
        subjects: page?.threads.map((thread) => thread.subject) ?? [],
        nextCursor: page?.nextCursor ?? null,
    }
}

function eachOnce(seen: readonly string[], expected: readonly string[]) {
    return JSON.stringify(seen.toSorted()) === JSON.stringify(expected.toSorted())
}

async function act(as: Client, body: { ids: string[]; action: string; label?: string }) {
    const answer = await as.post('/v1/threads/actions', body)
    if (answer.status !== 204) throw new Error(`${body.action} failed with ${answer.status}`)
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

    await deliver(BASE, {
        from: 'Ana Lopez <ana@north.test>',
        to: ME,
        subject: 'Quarterly numbers',
        text: 'The budget is attached.',
        messageId: '<numbers@north.test>',
        files: [{ name: 'budget.pdf', bytes: 300_000 }],
    })
    await deliver(BASE, {
        from: 'Bo Chen <bo@south.test>',
        to: ME,
        subject: 'Re: Quarterly numbers',
        text: 'Thanks, it looks good.',
        inReplyTo: '<numbers@north.test>',
    })
    await deliver(BASE, {
        from: 'Bo Chen <bo@south.test>',
        to: ME,
        cc: 'Ana Lopez <ana@north.test>',
        subject: 'Lunch plans',
        text: 'Tacos on Friday?',
    })
    await deliver(BASE, {
        from: 'Cy Diaz <cy@east.test>',
        to: SHOP,
        subject: 'Order shipped',
        text: 'Your parcel ships tomorrow. See you at re:Invent.',
    })
    await deliver(BASE, {
        from: 'News <news@letters.test>',
        to: ME,
        subject: 'Weekly newsletter',
        text: 'Five small tools.',
    })
    const sent = parsed(
        sendResultSchema,
        await owner.post('/v1/send', {
            idempotencyKey: randomUUID(),
            from: { name: 'Me', address: ME },
            to: [{ name: 'Dee Park', address: 'dee@west.test' }],
            cc: [],
            bcc: [],
            subject: 'Invoice for December',
            text: 'The invoice is attached.',
            uploads: [],
            context: { kind: 'new' },
        })
    )
    if (!sent) throw new Error('The invoice was not sent')
    const processed = await waitFor(async () => {
        const words = ['budget', 'thanks', 'tacos', 'parcel', 'tools', 'invoice']
        const results = await Promise.all(words.map((word) => found(owner, word)))
        return results.every((subjects) => subjects.length === 1)
    })
    if (!processed) throw new Error('The mail was not processed')

    const subjects = new Map(
        [...(await threadsIn(owner, 'inbox')), ...(await threadsIn(owner, 'archive'))].map(
            (thread) => [thread.subject, thread.id]
        )
    )
    const id = (subject: string) => {
        const value = subjects.get(subject)
        if (!value) throw new Error(`No conversation "${subject}"`)
        return value
    }
    await act(owner, { ids: [id('Lunch plans')], action: 'star' })
    await act(owner, { ids: [id('Lunch plans')], action: 'read' })
    await act(owner, { ids: [id('Order shipped')], action: 'archive' })
    await act(owner, { ids: [id('Weekly newsletter')], action: 'trash' })
    const work = parsed(
        labelSchema,
        await owner.post('/v1/labels', { name: 'Work', color: 'blue' })
    )
    const side = parsed(
        labelSchema,
        await owner.post('/v1/labels', { name: 'Side projects', color: 'green' })
    )
    if (!(work && side)) throw new Error('The labels were not made')
    await act(owner, { ids: [id('Quarterly numbers')], action: 'label', label: work.id })
    await act(owner, { ids: [id('Lunch plans')], action: 'label', label: side.id })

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

    finds('a word still finds its mail', await found(owner, 'budget'), ['Quarterly numbers'])
    finds('an empty search still finds nothing', await found(owner, '   '), [])
    finds('the trash stays out of a search', await found(owner, 'newsletter'), [])
    finds('an operator that search does not know is a word', await found(owner, 're:invent'), [
        'Order shipped',
    ])

    finds('from: finds the sender, and not a person on Cc', await found(owner, 'from:ana'), [
        'Quarterly numbers',
    ])
    finds(
        'from: takes a name with a space, in parentheses',
        await found(owner, 'from:(ana lopez)'),
        ['Quarterly numbers']
    )
    finds('from: takes an address', await found(owner, 'from:ana@north.test'), [
        'Quarterly numbers',
    ])
    finds(
        'from: finds every conversation with a message from the person',
        await found(owner, 'from:bo'),
        ['Lunch plans', 'Quarterly numbers']
    )
    finds('to: finds a person on Cc', await found(owner, 'to:ana'), ['Lunch plans'])
    finds('to: finds the recipient of sent mail', await found(owner, 'to:dee'), [
        'Invoice for December',
    ])
    finds('subject: looks in the subject', await found(owner, 'subject:lunch'), ['Lunch plans'])
    finds('and only there', await found(owner, 'subject:budget'), [])
    finds('a word with a minus leaves out the mail that has it', await found(owner, 'ana -tacos'), [
        'Quarterly numbers',
    ])
    finds('a word with a minus, alone, leaves out only that mail', await found(owner, '-tacos'), [
        'Invoice for December',
        'Order shipped',
        'Quarterly numbers',
    ])

    finds('has:attachment finds mail with a file', await found(owner, 'has:attachment'), [
        'Quarterly numbers',
    ])
    finds('larger: compares the size', await found(owner, 'larger:200K'), ['Quarterly numbers'])
    finds(
        'every condition holds for one message: from Ana and smaller than 200K is none',
        await found(owner, 'from:ana smaller:200K'),
        []
    )
    finds(
        'and from Bo with a file is none, although the conversation has a file',
        await found(owner, 'from:bo has:attachment'),
        []
    )
    const now = Date.now()
    finds("after: today finds today's mail", await found(owner, `after:${dayIn('UTC', now)}`), ALL)
    finds('before: today finds nothing', await found(owner, `before:${dayIn('UTC', now)}`), [])
    finds(
        "before: tomorrow finds today's mail",
        await found(owner, `before:${dayIn('UTC', now + DAY)}`),
        ALL
    )
    for (const zone of ['Pacific/Kiritimati', 'Etc/GMT+12']) {
        const today = dayIn(zone, now)
        finds(
            `after: counts days in the time zone that the app sends (${zone})`,
            await found(owner, `after:${today}`, zone),
            ALL
        )
        finds(`and so does before: (${zone})`, await found(owner, `before:${today}`, zone), [])
    }
    finds(
        'a time zone that does not exist counts as UTC',
        await found(owner, `after:${dayIn('UTC', now)}`, 'Nowhere/Land'),
        ALL
    )

    finds('in:inbox alone finds the inbox', await found(owner, 'in:inbox'), [
        'Lunch plans',
        'Quarterly numbers',
    ])
    finds('in:archive finds the archive', await found(owner, 'in:archive'), [
        'Invoice for December',
        'Order shipped',
    ])
    finds('in:sent finds sent mail', await found(owner, 'in:sent'), ['Invoice for December'])
    finds('in:trash finds the trash', await found(owner, 'in:trash'), ['Weekly newsletter'])
    finds('in:anywhere takes in the trash', await found(owner, 'in:anywhere newsletter'), [
        'Weekly newsletter',
    ])
    finds('is:starred finds starred mail', await found(owner, 'is:starred'), ['Lunch plans'])
    finds('is:unread finds unread mail', await found(owner, 'is:unread'), [
        'Order shipped',
        'Quarterly numbers',
    ])
    finds('is:read finds read mail', await found(owner, 'is:read'), [
        'Invoice for December',
        'Lunch plans',
    ])
    finds('label: finds a label in other capitals', await found(owner, 'label:work'), [
        'Quarterly numbers',
    ])
    finds(
        'label: takes a name with a space, in quotes',
        await found(owner, 'label:"side projects"'),
        ['Lunch plans']
    )
    finds('label: of a name that is no label finds nothing', await found(owner, 'label:travel'), [])
    finds(
        'conditions combine',
        await found(owner, 'from:ana has:attachment larger:100K label:work in:inbox'),
        ['Quarterly numbers']
    )

    finds('a member finds only the mail of their addresses', await found(member, 'in:anywhere'), [
        'Order shipped',
    ])
    finds("and not other people's mail by its sender", await found(member, 'from:ana'), [])

    const pagers = Array.from({ length: 52 }, (_, index) => `Pager ${index + 1}`)
    const pager = { from: 'Pat Page <pat@pages.test>', to: ME, text: 'One of many.' }
    await setClock(BASE, Date.now())
    for (const subject of pagers) await deliver(BASE, { ...pager, subject })
    await setClock(BASE, null)
    const whole = await searchPage(owner, 'pager')
    const rest = await searchPage(owner, 'pager', whole.nextCursor)
    check(
        'the pages of a search hold each result once, also when the results have one date',
        whole.ids.length === 50 && eachOnce([...whole.subjects, ...rest.subjects], pagers),
        { first: whole.subjects.length, next: rest.subjects }
    )
    const first = await searchPage(owner, 'pager')
    await act(owner, { ids: first.ids.slice(0, 1), action: 'trash' })
    const afterLeaving = await searchPage(owner, 'pager', first.nextCursor)
    check(
        'and when a result of the first page leaves before the next page',
        eachOnce([...first.subjects, ...afterLeaving.subjects], pagers),
        { next: afterLeaving.subjects }
    )
    const left = pagers.filter((subject) => subject !== first.subjects[0])
    const firstAgain = await searchPage(owner, 'pager')
    await deliver(BASE, { ...pager, subject: 'Pager 53' })
    const afterComing = await searchPage(owner, 'pager', firstAgain.nextCursor)
    check(
        'and when a new result comes before the next page',
        eachOnce([...firstAgain.subjects, ...afterComing.subjects], left),
        { next: afterComing.subjects }
    )

    const written = (name: string) =>
        search.fieldsText({ ...search.fieldsOf('', []), place: search.labelChoice(name).value })
    const notFound: string[] = []
    for (const name of ['Receipts (2025)', 'Say "hi"', 'Two  spaces', '📌']) {
        const label = parsed(labelSchema, await owner.post('/v1/labels', { name, color: 'blue' }))
        if (!label) throw new Error(`The label ${name} was not made`)
        await act(owner, { ids: [id('Lunch plans')], action: 'label', label: label.id })
        const subjects = await found(owner, written(name))
        if (JSON.stringify(subjects) !== JSON.stringify(['Lunch plans'])) notFound.push(name)
    }
    check(
        'search finds a label with brackets, quotes, two spaces or only an emoji in its name',
        notFound.length === 0,
        notFound
    )
}

function readBack() {
    const label = (name: string) => [{ kind: 'label', name }]
    const changed = LABEL_NAMES.filter((name) => {
        const value = search.labelChoice(name).value
        const text = search.fieldsText({ ...search.fieldsOf('', []), place: value })
        return (
            JSON.stringify(search.parseSearch(value)) !== JSON.stringify(label(name)) ||
            JSON.stringify(search.parseSearch(text)) !== JSON.stringify(label(name)) ||
            search.fieldsOf(text, [name]).place !== value
        )
    })
    check(
        "a label's name reads back as written, for every kind of name",
        changed.length === 0,
        changed
    )

    const moved: string[] = []
    for (let time = Date.UTC(2026, 0, 1); time < Date.UTC(2029, 0, 1); time += DAY) {
        const date = new Date(time).toISOString().slice(0, 10)
        for (const { label: within } of search.SPANS) {
            const fields = search.fieldsOf(
                search.fieldsText({ ...search.fieldsOf('', []), date, within }),
                []
            )
            if (fields.date !== date || fields.within !== within) {
                moved.push(`${date}, ${within}: ${fields.date}, ${fields.within}`)
            }
        }
    }
    check(
        'a date and its span read back as written, for every day of 2026 to 2028',
        moved.length === 0,
        { count: moved.length, first: moved.slice(0, 6) }
    )

    const twenty = Array.from({ length: 20 }, (_, index) => `word${index + 1}`).join(' ')
    const sixteen = twenty.split(' ').slice(0, 16).join(' ')
    const read = [search.readSearch(twenty), search.readSearch(sixteen)]
    check(
        'the parse result says how many conditions the mailbox leaves out',
        read[0]?.conditions.length === 16 && read[0].leftOut === 4 && read[1]?.leftOut === 0,
        read.map((each) => each.leftOut)
    )
    const kept = search.fieldsText(search.fieldsOf(twenty, []))
    check('and the search options keep them', kept === twenty, kept)
}

try {
    await main()
} finally {
    await worker.stop()
}
readBack()
finish()
