import * as z from 'zod/mini'
import {
    type ApiErrorCode,
    apiErrorSchema,
    codeResultSchema,
    copyListSchema,
    enrollResultSchema,
    sessionResultSchema,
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
    finish,
    rawMail,
    USER_AGENT,
} from './replay-kit.mts'

const ME = 'me@example.test'
const SHOP = 'shop@example.test'
const OTHERS = '*@example.test'
const BACKUP = 'backup@elsewhere.test'
const CATCH_ALL = 'catch-all@elsewhere.test'

const worker = await startWorker()
const anonymous = client(worker.base)

const handledSchema = z.object({
    rejectReason: z.optional(z.string()),
    forwards: z.array(z.object({ recipient: z.string() })),
})

async function deliver(to: string, subject: string) {
    const from = 'alice@sender.test'
    const url = `${worker.base}/cdn-cgi/handler/email?format=json&from=${from}&to=${encodeURIComponent(to)}`
    const response = await fetch(url, {
        method: 'POST',
        body: rawMail({ from: `Alice <${from}>`, to, subject }),
        headers: { 'user-agent': USER_AGENT },
    })
    const handled = handledSchema.parse(await response.json())
    return {
        forwards: handled.forwards.map((forward) => forward.recipient),
        rejected: handled.rejectReason !== undefined,
    }
}

function refused(answer: Answer, status: number, code: ApiErrorCode) {
    const error = apiErrorSchema.safeParse(answer.body)
    return answer.status === status && error.success && error.data.error.code === code
}

function copiesIn(answer: Answer) {
    const list = copyListSchema.safeParse(answer.body)
    return list.success ? list.data.copies : null
}

async function subjectsOf(as: Client, view: string) {
    const page = threadPageSchema.safeParse((await as.get(`/v1/threads?view=${view}`)).body)
    return page.success ? page.data.threads.map((thread) => thread.subject) : []
}

function same(seen: unknown, expected: unknown) {
    return JSON.stringify(seen) === JSON.stringify(expected)
}

async function member(owner: Client) {
    const person = userSchema.parse(
        (
            await owner.post('/v1/people', {
                name: 'Sam',
                username: 'sam',
                role: 'member',
                addresses: [ME],
            })
        ).body
    )
    const invite = codeResultSchema.parse(
        (await owner.post('/v1/codes', { kind: 'invite', userId: person.id })).body
    )
    const session = sessionResultSchema.parse(
        (
            await anonymous.post('/v1/session', {
                code: invite.code,
                name: 'Sam laptop',
                platform: 'web',
                mode: 'token',
            })
        ).body
    )
    return client(worker.base, bearer(session.token ?? ''))
}

async function main() {
    const enrolled = enrollResultSchema.parse(
        (
            await anonymous.post(
                '/v1/devices',
                { name: 'Owner phone', platform: 'ios' },
                bearer(worker.enrollSecret)
            )
        ).body
    )
    const owner = client(worker.base, bearer(enrolled.token))
    await owner.patch('/v1/mailbox', { domains: ['example.test'] })
    await addAddresses(owner, [ME, SHOP])

    check('a new mailbox forwards no copies', same(copiesIn(await owner.get('/v1/copies')), []))
    const set = await owner.put(`/v1/copies/${ME}`, { to: ' Backup@Elsewhere.test' })
    check(
        'an owner sets a copy for one of the addresses',
        same(copiesIn(set), [{ key: ME, to: BACKUP, refused: false }]),
        set
    )
    const copied = await deliver(ME, 'Copied')
    check(
        'its mail comes to the inbox, and a copy goes to the outside address',
        same(copied, { forwards: [BACKUP], rejected: false }) &&
            (await subjectsOf(owner, 'inbox')).includes('Copied'),
        copied
    )
    const tagged = await deliver('me+news@example.test', 'Tagged')
    check('so does the mail for the address with a tag', same(tagged.forwards, [BACKUP]), tagged)
    const shop = await deliver(SHOP, 'Not copied')
    check('mail for another address goes nowhere else', same(shop.forwards, []), shop)

    const both = await owner.put(`/v1/copies/${OTHERS}`, { to: CATCH_ALL })
    check(
        "and a copy for the domain's other addresses",
        same(copiesIn(both), [
            { key: OTHERS, to: CATCH_ALL, refused: false },
            { key: ME, to: BACKUP, refused: false },
        ]),
        both
    )
    const other = await deliver('stranger@example.test', 'For a stranger')
    check(
        'mail for another address at the domain waits in Other addresses, and its copy goes out',
        same(other.forwards, [CATCH_ALL]) &&
            (await subjectsOf(owner, 'other')).includes('For a stranger'),
        other
    )
    await owner.patch('/v1/mailbox', { otherMail: 'refuse' })
    const onlyCopy = await deliver('nobody@example.test', 'Only copied')
    check(
        'when the owner refuses such mail, it only goes to the copy',
        same(onlyCopy, { forwards: [CATCH_ALL], rejected: false }) &&
            !(await subjectsOf(owner, 'other')).includes('Only copied'),
        onlyCopy
    )
    await owner.patch('/v1/mailbox', { otherMail: 'keep' })

    check(
        'an address that the mailbox does not have gets no copy',
        refused(await owner.put('/v1/copies/nobody@example.test', { to: BACKUP }), 404, 'not_found')
    )
    check(
        'nor does another domain',
        refused(await owner.put('/v1/copies/*@other.test', { to: BACKUP }), 404, 'not_found')
    )
    check(
        "a copy cannot go to the mailbox's own domain",
        refused(await owner.put(`/v1/copies/${ME}`, { to: SHOP }), 400, 'invalid_request')
    )
    check(
        'nor to something that is not an address',
        refused(await owner.put(`/v1/copies/${ME}`, { to: 'backup' }), 400, 'invalid_request')
    )

    const sam = await member(owner)
    check(
        'a member neither sees nor sets copies',
        refused(await sam.get('/v1/copies'), 403, 'forbidden') &&
            refused(await sam.put(`/v1/copies/${ME}`, { to: BACKUP }), 403, 'forbidden') &&
            refused(await sam.delete(`/v1/copies/${ME}`), 403, 'forbidden')
    )

    const removed = await owner.delete(`/v1/copies/${OTHERS}`)
    check(
        'an owner removes a copy',
        same(copiesIn(removed), [{ key: ME, to: BACKUP, refused: false }]),
        removed
    )
    const uncopied = await deliver('stranger@example.test', 'No longer copied')
    check('and its mail goes nowhere else', same(uncopied.forwards, []), uncopied)

    await owner.put(`/v1/copies/${SHOP}`, { to: BACKUP })
    await owner.delete(`/v1/addresses/${SHOP}`)
    const after = await owner.get('/v1/copies')
    const gone = await deliver(SHOP, 'For a removed address')
    check(
        'removing an address removes its copy',
        same(copiesIn(after), [{ key: ME, to: BACKUP, refused: false }]) && same(gone.forwards, []),
        { after: after.body, gone }
    )
}

try {
    await main()
} finally {
    worker.stop()
}
finish()
