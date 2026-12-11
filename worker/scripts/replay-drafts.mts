import { randomUUID } from 'node:crypto'
import * as z from 'zod/mini'
import {
    type ApiErrorCode,
    apiErrorSchema,
    bodySchema,
    codeResultSchema,
    type draftContentSchema,
    draftListSchema,
    draftSavedSchema,
    draftSchema,
    draftSummaryListSchema,
    enrollResultSchema,
    recipientsSchema,
    sendResultSchema,
    sessionResultSchema,
    statusSchema,
    threadDetailSchema,
    threadPageSchema,
    userSchema,
} from '../shared/contract.ts'
import { startReplayWorker } from './local-worker.mts'
import {
    type Answer,
    addAddresses,
    bearer,
    type Client,
    check,
    client,
    finish,
    waitFor,
} from './replay-kit.mts'

const ME = 'me@example.test'
const SHOP = 'shop@example.test'
const ALLOWED = ['alice@sender.test', 'bob@sender.test', 'carol@sender.test', ME, SHOP]
const STRANGER = 'stranger@sender.test'
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
)
const PDF = Buffer.from('%PDF-1.4\n% an invoice for the replay\n%%EOF\n')

const worker = await startReplayWorker('replay-drafts', { allowed: ALLOWED })
const BASE = worker.base
const anonymous = client(BASE)

function parsed<T>(schema: z.ZodMiniType<T>, answer: Answer) {
    const result = schema.safeParse(answer.body)
    return result.success ? result.data : null
}

function refused(answer: Answer, status: number, code: ApiErrorCode) {
    return answer.status === status && parsed(apiErrorSchema, answer)?.error.code === code
}

const sentSchema = z.object({
    subject: z.string(),
    messageId: z.string(),
    to: z.array(z.string()),
    cc: z.optional(z.array(z.string())),
    headers: z.optional(z.record(z.string(), z.string())),
    text: z.optional(z.string()),
    html: z.optional(z.string()),
    attachments: z.array(
        z.object({
            filename: z.string(),
            contentType: z.string(),
            disposition: z.string(),
            size: z.number(),
        })
    ),
})
const sentListSchema = z.object({
    result: z.array(z.object({ subject: z.string(), messageId: z.string() })),
})

async function sentMail(subject: string) {
    const list = sentListSchema.parse(
        await (await fetch(`${BASE}/cdn-cgi/explorer/api/local/email/sending?per_page=100`)).json()
    )
    const found = list.result.filter((mail) => mail.subject === subject)
    const first = found[0]
    if (!first) return { count: 0, mail: null }
    const detail = await fetch(
        `${BASE}/cdn-cgi/explorer/api/local/email/sending?email_id=${encodeURIComponent(first.messageId)}`
    )
    const mail = z.object({ result: sentSchema }).parse(await detail.json()).result
    return { count: found.length, mail }
}

type Content = z.input<typeof draftContentSchema>

function content(change: Partial<Content> = {}): Content {
    return {
        from: { name: 'Me', address: ME },
        to: [{ name: 'Bob', address: 'bob@sender.test' }],
        cc: [],
        bcc: [],
        subject: 'Plans',
        text: 'Hello Bob',
        html: null,
        context: { kind: 'new' },
        files: [],
        ...change,
    }
}

function sendOf(draft: Content, idempotencyKey: string) {
    return {
        idempotencyKey,
        from: draft.from,
        to: draft.to,
        cc: draft.cc,
        bcc: draft.bcc,
        subject: draft.subject,
        text: draft.text,
        uploads: [],
        context: draft.context,
    }
}

async function faults(given?: { failWritesPrefix: string | null; holdReadsPrefix: string | null }) {
    const answer = await fetch(
        `${BASE}/replay/faults`,
        given ? { method: 'POST', body: JSON.stringify(given) } : {}
    )
    return z.object({ held: z.number() }).parse(await answer.json()).held
}

async function runAlarm() {
    await fetch(`${BASE}/replay/alarm`, { method: 'POST' })
}

async function inBucket(key: string) {
    const answer = await fetch(`${BASE}/replay/stored?key=${encodeURIComponent(key)}`)
    return z.object({ stored: z.boolean() }).parse(await answer.json()).stored
}

async function upload(as: { auth: Record<string, string> }, bytes: Buffer, type: string) {
    const id = randomUUID()
    const response = await fetch(`${BASE}/v1/uploads/${id}`, {
        method: 'PUT',
        body: bytes,
        headers: { ...as.auth, 'content-type': type },
    })
    if (response.status !== 201) throw new Error(`Upload failed with ${response.status}`)
    return id
}

async function changesOf(as: Client) {
    const status = parsed(statusSchema, await as.get('/v1/status'))
    return { lists: status?.changes, drafts: status?.draftChanges }
}

async function deliverRaw(from: string, raw: string) {
    const url = `${BASE}/cdn-cgi/handler/email?from=${encodeURIComponent(from)}&to=${encodeURIComponent(ME)}`
    await fetch(url, { method: 'POST', body: raw })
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
    const owner = { ...client(BASE, bearer(enrolled.token)), auth: bearer(enrolled.token) }
    await addAddresses(owner, [ME, SHOP])

    await deliverRaw(
        'alice@sender.test',
        [
            'From: Alice <alice@sender.test>',
            `To: Me <${ME}>`,
            'Cc: Carol <carol@sender.test>',
            'Subject: Invoice for December',
            'Message-ID: <invoice@sender.test>',
            'MIME-Version: 1.0',
            'Content-Type: multipart/mixed; boundary="mix"',
            '',
            '--mix',
            'Content-Type: text/plain; charset=utf-8',
            '',
            'The invoice is attached.',
            '--mix',
            'Content-Type: application/pdf; name="invoice.pdf"',
            'Content-Disposition: attachment; filename="invoice.pdf"',
            'Content-Transfer-Encoding: base64',
            '',
            PDF.toString('base64'),
            '--mix--',
            '',
        ].join('\r\n')
    )
    await waitFor(async () => {
        const page = parsed(threadPageSchema, await owner.get('/v1/threads?view=inbox'))
        return page?.threads.length === 1
    })
    const invoiceThread = parsed(threadPageSchema, await owner.get('/v1/threads?view=inbox'))
        ?.threads[0]
    const invoice = invoiceThread
        ? parsed(threadDetailSchema, await owner.get(`/v1/threads/${invoiceThread.id}`))
        : null
    const original = invoice?.messages[0]
    const pdf = original?.attachments[0]
    if (!(invoice && original && pdf)) throw new Error('The invoice did not arrive')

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
    const invite = parsed(
        codeResultSchema,
        await owner.post('/v1/codes', { kind: 'invite', userId: created.id })
    )
    const joined = parsed(
        sessionResultSchema,
        await anonymous.post('/v1/session', {
            code: invite?.code ?? '',
            name: 'Sam laptop',
            platform: 'web',
            mode: 'token',
        })
    )
    if (!joined?.token) throw new Error('The member could not join')
    const member = { ...client(BASE, bearer(joined.token)), auth: bearer(joined.token) }

    const draftId = randomUUID()
    const beforeSave = await changesOf(owner)
    const first = await owner.put(`/v1/drafts/${draftId}`, { rev: 0, content: content() })
    const afterSave = await changesOf(owner)
    check(
        'a new draft is saved as its first version',
        parsed(draftSavedSchema, first)?.rev === 1,
        first.body
    )
    check(
        'a save changes the number of the drafts, and not the number of the lists',
        (afterSave.drafts ?? 0) > (beforeSave.drafts ?? 0) && afterSave.lists === beforeSave.lists,
        { beforeSave, afterSave }
    )
    const listed = parsed(draftListSchema, await owner.get('/v1/drafts'))?.drafts ?? []
    check(
        'it is in the list of drafts, as it was saved',
        listed.length === 1 &&
            listed[0]?.id === draftId &&
            JSON.stringify(listed[0].content) === JSON.stringify(content()),
        listed
    )
    check(
        'a save that started from an older version is refused',
        refused(
            await owner.put(`/v1/drafts/${draftId}`, {
                rev: 0,
                content: content({ subject: 'Other device' }),
            }),
            409,
            'draft_changed'
        )
    )
    const second = await owner.put(`/v1/drafts/${draftId}`, {
        rev: 1,
        content: content({ subject: 'Plans for Friday' }),
    })
    check(
        'a save that started from the newest version goes through',
        parsed(draftSavedSchema, second)?.rev === 2 &&
            parsed(draftSchema, await owner.get(`/v1/drafts/${draftId}`))?.content.subject ===
                'Plans for Friday'
    )
    const replyId = randomUUID()
    await owner.put(`/v1/drafts/${replyId}`, {
        rev: 0,
        content: content({ context: { kind: 'reply', messageId: original.id } }),
    })
    check(
        'a reply draft knows its conversation',
        parsed(draftSchema, await owner.get(`/v1/drafts/${replyId}`))?.threadId ===
            invoice.thread.id
    )
    check(
        "a member does not see the owner's drafts",
        (parsed(draftListSchema, await member.get('/v1/drafts'))?.drafts.length ?? -1) === 0 &&
            refused(await member.get(`/v1/drafts/${draftId}`), 404, 'not_found') &&
            refused(
                await member.put(`/v1/drafts/${draftId}`, {
                    rev: 2,
                    content: content({ from: { name: 'Sam', address: SHOP } }),
                }),
                404,
                'not_found'
            )
    )
    check(
        "a member cannot keep a draft from another person's address",
        refused(
            await member.put(`/v1/drafts/${randomUUID()}`, { rev: 0, content: content() }),
            403,
            'forbidden'
        )
    )
    await owner.patch('/v1/me', { name: 'Olive' })
    const shop = { name: 'Shop', address: SHOP }
    const publicId = randomUUID()
    await owner.put(`/v1/drafts/${publicId}`, {
        rev: 0,
        content: content({ from: shop, subject: 'For the team' }),
        visibility: 'public',
    })
    const personalId = randomUUID()
    await owner.put(`/v1/drafts/${personalId}`, {
        rev: 0,
        content: content({ from: shop, subject: 'Just mine' }),
    })
    const elsewhereId = randomUUID()
    await owner.put(`/v1/drafts/${elsewhereId}`, {
        rev: 0,
        content: content({ subject: 'For my address' }),
        visibility: 'public',
    })
    const samSees = parsed(draftListSchema, await member.get('/v1/drafts'))?.drafts ?? []
    const ownerSees = parsed(draftListSchema, await owner.get('/v1/drafts'))?.drafts ?? []
    check(
        'a public draft shows to everyone who has its From address, with who started it',
        JSON.stringify(samSees.map((draft) => [draft.id, draft.visibility, draft.author])) ===
            JSON.stringify([[publicId, 'public', { kind: 'other', name: 'Olive' }]]) &&
            parsed(draftSchema, await member.get(`/v1/drafts/${publicId}`))?.content.subject ===
                'For the team',
        samSees
    )
    check(
        'its author sees it as their own',
        ownerSees.find((draft) => draft.id === publicId)?.author.kind === 'me' &&
            ownerSees.find((draft) => draft.id === personalId)?.visibility === 'personal',
        ownerSees
    )
    check(
        'a personal draft, and a public draft of an address that a person does not have, stay hidden',
        refused(await member.get(`/v1/drafts/${personalId}`), 404, 'not_found') &&
            refused(await member.get(`/v1/drafts/${elsewhereId}`), 404, 'not_found')
    )
    const samChange = await member.put(`/v1/drafts/${publicId}`, {
        rev: 1,
        content: content({ from: shop, subject: 'For the team, from Sam' }),
        visibility: 'public',
    })
    check(
        'another person with the address changes a public draft, and its author sees the change',
        parsed(draftSavedSchema, samChange)?.rev === 2 &&
            parsed(draftSchema, await owner.get(`/v1/drafts/${publicId}`))?.content.subject ===
                'For the team, from Sam',
        samChange.body
    )
    check(
        'only its author changes who sees it',
        refused(
            await member.put(`/v1/drafts/${publicId}`, {
                rev: 2,
                content: content({ from: shop, subject: 'Hidden by Sam' }),
                visibility: 'personal',
            }),
            403,
            'forbidden'
        ) && parsed(draftSchema, await owner.get(`/v1/drafts/${publicId}`))?.rev === 2
    )
    const discardId = randomUUID()
    await owner.put(`/v1/drafts/${discardId}`, {
        rev: 0,
        content: content({ from: shop, subject: 'Not needed' }),
        visibility: 'public',
    })
    check(
        'another person can discard a public draft',
        (await member.delete(`/v1/drafts/${discardId}`)).status === 204 &&
            refused(await owner.get(`/v1/drafts/${discardId}`), 404, 'not_found')
    )

    const notesId = randomUUID()
    const notes = content({
        subject: 'Long notes',
        cc: [{ name: 'Carol', address: 'carol@sender.test' }],
        text: `😀 ${'x'.repeat(400)}`,
        html: `<p>😀 ${'x'.repeat(400)}</p>`,
        files: [
            {
                id: randomUUID(),
                filename: 'a.pdf',
                mimeType: 'application/pdf',
                size: 10,
                inline: false,
            },
            { id: randomUUID(), filename: 'b.png', mimeType: 'image/png', size: 10, inline: true },
        ],
    })
    await owner.put(`/v1/drafts/${notesId}`, { rev: 0, content: notes })
    const ownerList = parsed(draftListSchema, await owner.get('/v1/drafts'))?.drafts ?? []
    const ownerSummaries = await owner.get('/v1/drafts/summaries')
    const summaries = parsed(draftSummaryListSchema, ownerSummaries)?.drafts ?? []
    const noteSummary = summaries.find((summary) => summary.id === notesId)
    check(
        'the summaries list the same drafts as the full list, the newest first',
        summaries.length > 1 &&
            JSON.stringify(summaries.map((summary) => [summary.id, summary.rev])) ===
                JSON.stringify(ownerList.map((draft) => [draft.id, draft.rev])),
        { summaries: summaries.map((summary) => summary.id), list: ownerList.map((d) => d.id) }
    )
    check(
        'a summary has the people, the subject, the first 300 characters and the count of attached files',
        noteSummary?.subject === 'Long notes' &&
            noteSummary.to[0]?.address === 'bob@sender.test' &&
            noteSummary.cc[0]?.address === 'carol@sender.test' &&
            noteSummary.bcc.length === 0 &&
            noteSummary.snippet === `😀 ${'x'.repeat(298)}` &&
            noteSummary.attachmentCount === 1 &&
            noteSummary.author.kind === 'me' &&
            noteSummary.visibility === 'personal',
        noteSummary
    )
    check(
        'and no text beyond that',
        noteSummary !== undefined &&
            !JSON.stringify(ownerSummaries.body).includes('<p>') &&
            !JSON.stringify(ownerSummaries.body).includes('x'.repeat(299)),
        ownerSummaries.status
    )
    const samSummaries = parsed(draftSummaryListSchema, await member.get('/v1/drafts/summaries'))
    check(
        'a member sees the summaries of the drafts that they see',
        JSON.stringify(samSummaries?.drafts.map((summary) => [summary.id, summary.author])) ===
            JSON.stringify([[publicId, { kind: 'other', name: 'Olive' }]]),
        samSummaries
    )
    const ownerStatus = parsed(statusSchema, await owner.get('/v1/status'))
    const samStatus = parsed(statusSchema, await member.get('/v1/status'))
    check(
        'the status counts the drafts that each person sees',
        ownerStatus?.drafts === ownerList.length && samStatus?.drafts === 1,
        { owner: ownerStatus?.drafts, list: ownerList.length, sam: samStatus?.drafts }
    )
    await owner.delete(`/v1/drafts/${notesId}`)

    const teamSendId = randomUUID()
    const teamSend = content({ from: shop, subject: 'Sent by Sam' })
    await owner.put(`/v1/drafts/${teamSendId}`, { rev: 0, content: teamSend, visibility: 'public' })
    const samSent = await member.post('/v1/send', {
        idempotencyKey: teamSendId,
        from: shop,
        to: teamSend.to,
        cc: [],
        bcc: [],
        subject: teamSend.subject,
        text: teamSend.text,
        uploads: [],
        context: { kind: 'new' },
    })
    check(
        'a public draft that another person sends leaves everyone',
        samSent.status === 201 &&
            (await sentMail('Sent by Sam')).count === 1 &&
            refused(await owner.get(`/v1/drafts/${teamSendId}`), 404, 'not_found'),
        samSent.body
    )
    const secretId = randomUUID()
    const secret = content({ from: shop, subject: 'Owner secret plan' })
    await owner.put(`/v1/drafts/${secretId}`, { rev: 0, content: secret })
    const samSentSecret = await member.post('/v1/send', {
        idempotencyKey: secretId,
        from: shop,
        to: secret.to,
        cc: [],
        bcc: [],
        subject: 'Owner second secret',
        text: secret.text,
        uploads: [],
        context: { kind: 'new' },
    })
    check(
        'a send leaves the draft with its key when the sender does not see that draft',
        samSentSecret.status === 201 &&
            parsed(draftSchema, await owner.get(`/v1/drafts/${secretId}`))?.content.subject ===
                'Owner secret plan',
        samSentSecret.body
    )
    const planId = await upload(owner, PNG, 'image/png')
    const withPlan = content({
        from: shop,
        subject: 'For the team, from Sam',
        files: [
            {
                id: planId,
                filename: 'plan.png',
                mimeType: 'image/png',
                size: PNG.length,
                inline: false,
            },
        ],
    })
    await owner.put(`/v1/drafts/${publicId}`, { rev: 2, content: withPlan })
    const samFile = await fetch(`${BASE}/v1/uploads/${planId}`, { headers: member.auth })
    check(
        'a file of a public draft opens for everyone who sees the draft',
        samFile.status === 200 && Buffer.from(await samFile.arrayBuffer()).equals(PNG),
        samFile.status
    )
    const samReplace = await fetch(`${BASE}/v1/uploads/${planId}`, {
        method: 'PUT',
        body: PDF,
        headers: { ...member.auth, 'content-type': 'application/pdf' },
    })
    const ownerFile = await fetch(`${BASE}/v1/uploads/${planId}`, { headers: owner.auth })
    check(
        'only the person who uploaded a file can replace it',
        samReplace.status === 403 && Buffer.from(await ownerFile.arrayBuffer()).equals(PNG),
        samReplace.status
    )
    await owner.put(`/v1/drafts/${publicId}`, { rev: 3, content: withPlan, visibility: 'personal' })
    check(
        'once its author makes it personal, it is gone for the others, with its file',
        !(parsed(draftListSchema, await member.get('/v1/drafts'))?.drafts ?? []).some(
            (draft) => draft.id === publicId
        ) &&
            refused(await member.get(`/v1/drafts/${publicId}`), 404, 'not_found') &&
            refused(
                await member.put(`/v1/drafts/${publicId}`, { rev: 4, content: withPlan }),
                404,
                'not_found'
            ) &&
            (await fetch(`${BASE}/v1/uploads/${planId}`, { headers: member.auth })).status ===
                404 &&
            (await fetch(`${BASE}/v1/uploads/${planId}`, { headers: owner.auth })).status === 200
    )

    check(
        'a draft holds at most about 1.9 MB of text',
        refused(
            await owner.put(`/v1/drafts/${randomUUID()}`, {
                rev: 0,
                content: content({ html: 'x'.repeat(1_950_000) }),
            }),
            413,
            'payload_too_large'
        )
    )

    const beforeUpload = await changesOf(owner)
    const imageId = await upload(owner, PNG, 'image/png')
    const afterUpload = await changesOf(owner)
    check(
        'an upload changes neither number',
        afterUpload.lists === beforeUpload.lists && afterUpload.drafts === beforeUpload.drafts,
        { beforeUpload, afterUpload }
    )
    const image = await fetch(`${BASE}/v1/uploads/${imageId}`, { headers: owner.auth })
    check(
        'a file of a draft reads back, as a file without an origin',
        image.status === 200 &&
            Buffer.from(await image.arrayBuffer()).equals(PNG) &&
            image.headers.get('content-type') === 'image/png' &&
            image.headers.get('content-security-policy')?.includes('sandbox') === true
    )
    check(
        'another person cannot read it',
        (await fetch(`${BASE}/v1/uploads/${imageId}`, { headers: member.auth })).status === 404
    )

    const html = `<p>Hello <b>Bob</b></p><ul><li>one</li><li>two</li></ul><p><img src="cid:${imageId}" alt="dot"></p><p onclick="steal()">Bye</p><script>steal()</script>`
    const rich = content({
        subject: 'Rich hello',
        text: 'Hello Bob\none\ntwo\nBye',
        html,
        files: [
            {
                id: imageId,
                filename: 'dot.png',
                mimeType: 'image/png',
                size: PNG.length,
                inline: true,
            },
        ],
    })
    await owner.put(`/v1/drafts/${draftId}`, { rev: 2, content: rich })
    const sendRich = {
        idempotencyKey: draftId,
        from: rich.from,
        to: rich.to,
        cc: [],
        bcc: [],
        subject: rich.subject,
        text: rich.text,
        html,
        uploads: [{ id: imageId, filename: 'dot.png', mimeType: 'image/png', inline: true }],
        context: { kind: 'new' },
    }
    const sent = parsed(sendResultSchema, await owner.post('/v1/send', sendRich))
    check('a draft with HTML and an image sends', sent !== null)
    const out = await sentMail('Rich hello')
    check(
        'the HTML goes out cleaned, with its image as an inline part',
        out.mail?.html?.includes('<b>Bob</b>') === true &&
            out.mail.html.includes('<li>two</li>') &&
            out.mail.html.includes(`src="cid:${imageId}"`) &&
            !out.mail.html.includes('script') &&
            !out.mail.html.includes('onclick') &&
            out.mail.attachments.length === 1 &&
            out.mail.attachments[0]?.disposition === 'inline' &&
            out.mail.attachments[0].size === PNG.length,
        out.mail
    )
    check('and the text goes with it', out.mail?.text === rich.text, out.mail?.text)
    check(
        'a sent draft leaves every device',
        refused(await owner.get(`/v1/drafts/${draftId}`), 404, 'not_found') &&
            refused(
                await owner.put(`/v1/drafts/${draftId}`, { rev: 0, content: rich }),
                409,
                'draft_changed'
            )
    )
    await owner.post('/v1/send', sendRich)
    check('sending it again delivers it once', (await sentMail('Rich hello')).count === 1)
    const copy = sent
        ? parsed(threadDetailSchema, await owner.get(`/v1/threads/${sent.threadId}`))
        : null
    const copyMessage = copy?.messages.at(-1)
    const copyBody = copyMessage
        ? parsed(bodySchema, await owner.get(`/v1/messages/${copyMessage.id}/body`))
        : null
    const shownImage =
        copyBody?.kind === 'html' ? copyBody.html.match(/src="(\/v1\/files\/[^"]+)"/u)?.[1] : null
    const shownBytes = shownImage
        ? Buffer.from(
              await (await fetch(`${BASE}${shownImage.replaceAll('&amp;', '&')}`)).arrayBuffer()
          )
        : null
    check(
        'the sent copy shows the HTML and its image, and no paper clip',
        copyBody?.kind === 'html' &&
            copyBody.html.includes('<b>Bob</b>') &&
            shownBytes?.equals(PNG) === true &&
            copy?.thread.hasAttachments === false,
        { copyBody, shownImage }
    )

    const replyAll = await owner.post('/v1/send', {
        idempotencyKey: replyId,
        from: { name: 'Me', address: ME },
        to: [{ name: 'Alice', address: 'alice@sender.test' }],
        cc: [{ name: 'Carol', address: 'carol@sender.test' }],
        bcc: [],
        subject: 'Re: Invoice for December',
        text: 'Thanks, paid.',
        html: '<p>Thanks, <i>paid</i>.</p>',
        uploads: [],
        context: { kind: 'reply', messageId: original.id },
    })
    const answered = await sentMail('Re: Invoice for December')
    check(
        'a reply to all goes to everyone, with the headers that thread it',
        replyAll.status === 201 &&
            answered.mail?.cc?.some((address) => address.includes('carol@sender.test')) === true &&
            answered.mail.headers?.['In-Reply-To'] === '<invoice@sender.test>' &&
            answered.mail.headers.References?.includes('<invoice@sender.test>') === true,
        answered.mail
    )
    check(
        'and its draft is gone',
        refused(await owner.get(`/v1/drafts/${replyId}`), 404, 'not_found')
    )

    const twiceId = randomUUID()
    const older = content({ subject: 'Older words' })
    await owner.put(`/v1/drafts/${twiceId}`, { rev: 0, content: older })
    await owner.put(`/v1/drafts/${twiceId}`, {
        rev: 1,
        content: content({ subject: 'Newer words' }),
    })
    const stale = await owner.post('/v1/send', { ...sendOf(older, twiceId), draftRev: 1 })
    check(
        'a send of an older version of a draft is refused, and the newer version stays',
        refused(stale, 409, 'draft_changed') &&
            (await sentMail('Older words')).count === 0 &&
            parsed(draftSchema, await owner.get(`/v1/drafts/${twiceId}`))?.content.subject ===
                'Newer words',
        stale.body
    )
    const newer = { ...sendOf(content({ subject: 'Newer words' }), twiceId), draftRev: 2 }
    const newerSent = parsed(sendResultSchema, await owner.post('/v1/send', newer))
    const newerAgain = parsed(sendResultSchema, await owner.post('/v1/send', newer))
    check(
        'the newest version sends, and so does a retry once its draft is gone',
        newerSent !== null && newerAgain?.messageId === newerSent.messageId,
        { newerSent, newerAgain }
    )
    check(
        'a message without a draft sends as version 0',
        (
            await owner.post('/v1/send', {
                ...sendOf(content({ subject: 'No draft' }), randomUUID()),
                draftRev: 0,
            })
        ).status === 201
    )
    const busyFile = await upload(owner, PDF, 'application/pdf')
    const busyId = randomUUID()
    const busy = content({ subject: 'Sent while edited' })
    await owner.put(`/v1/drafts/${busyId}`, { rev: 0, content: busy })
    await faults({ failWritesPrefix: null, holdReadsPrefix: `upload/${busyFile}` })
    const sending = owner.post('/v1/send', {
        ...sendOf(busy, busyId),
        uploads: [{ id: busyFile, filename: 'notes.pdf', mimeType: 'application/pdf' }],
        draftRev: 1,
    })
    await waitFor(async () => (await faults()) > 0)
    const duringSend = await owner.put(`/v1/drafts/${busyId}`, {
        rev: 1,
        content: content({ subject: 'Changed while it went out' }),
    })
    await faults({ failWritesPrefix: null, holdReadsPrefix: null })
    const busySent = await sending
    check(
        'while a send runs, its draft does not save',
        refused(duringSend, 409, 'draft_changed') && busySent.status === 201,
        { save: duringSend.status, send: busySent.status }
    )

    const keptFile = await upload(owner, PDF, 'application/pdf')
    const keptFiles = [{ id: keptFile, filename: 'notes.pdf', mimeType: 'application/pdf' }]
    await owner.post('/v1/send', {
        ...sendOf(content({ subject: 'Kept writing' }), randomUUID()),
        uploads: keptFiles,
    })
    const keptAgain = await owner.post('/v1/send', {
        ...sendOf(content({ subject: 'Kept writing, again' }), randomUUID()),
        uploads: keptFiles,
    })
    check(
        'a send refuses a file whose upload went out with another message',
        refused(keptAgain, 422, 'upload_missing') &&
            (await sentMail('Kept writing, again')).count === 0,
        keptAgain.body
    )
    const ownersFile = await upload(owner, PDF, 'application/pdf')
    const samTakes = await member.post('/v1/send', {
        ...sendOf(content({ from: shop, subject: 'With the owner file' }), randomUUID()),
        uploads: [{ id: ownersFile, filename: 'notes.pdf', mimeType: 'application/pdf' }],
    })
    check(
        'and a file that the sender may not open',
        refused(samTakes, 422, 'upload_missing') &&
            (await sentMail('With the owner file')).count === 0,
        samTakes.body
    )

    const noTexts = { failWritesPrefix: 'body/', holdReadsPrefix: null }
    const noFaults = { failWritesPrefix: null, holdReadsPrefix: null }
    await faults(noTexts)
    const kept = parsed(
        sendResultSchema,
        await owner.post('/v1/send', sendOf(content({ subject: 'Kept for R2' }), randomUUID()))
    )
    const keptBody = kept
        ? parsed(bodySchema, await owner.get(`/v1/messages/${kept.messageId}/body`))
        : null
    check(
        'a sent message shows its text while R2 refuses to keep it',
        keptBody?.kind === 'text' && keptBody.text === 'Hello Bob',
        keptBody
    )
    const dropped = parsed(
        sendResultSchema,
        await owner.post('/v1/send', sendOf(content({ subject: 'Deleted first' }), randomUUID()))
    )
    await owner.post('/v1/threads/actions', { ids: [dropped?.threadId], action: 'delete' })
    await faults(noFaults)
    await runAlarm()
    check(
        'R2 gets the text later',
        kept !== null && (await inBucket(`body/${kept.messageId}.txt`)),
        kept
    )
    check(
        'unless its message was deleted for good before',
        dropped !== null && !(await inBucket(`body/${dropped.messageId}.txt`)),
        dropped
    )
    const huge = await owner.post('/v1/send', {
        ...sendOf(content({ subject: 'Too long to keep' }), randomUUID()),
        html: `<p>${'x'.repeat(2_000_000)}</p>`,
    })
    check(
        'a message whose text is larger than the mailbox keeps is refused before it goes out',
        refused(huge, 413, 'message_too_large') && (await sentMail('Too long to keep')).count === 0,
        huge.body
    )

    const forward = parsed(
        sendResultSchema,
        await owner.post('/v1/send', {
            idempotencyKey: randomUUID(),
            from: { name: 'Me', address: ME },
            to: [{ name: 'Bob', address: 'bob@sender.test' }],
            cc: [],
            bcc: [],
            subject: 'Fwd: Invoice for December',
            text: 'For you.',
            html: '<p>For you.</p>',
            uploads: [],
            context: { kind: 'forward', messageId: original.id, attachmentIds: [pdf.id] },
        })
    )
    const forwarded = await sentMail('Fwd: Invoice for December')
    const forwardCopy = forward
        ? parsed(threadDetailSchema, await owner.get(`/v1/threads/${forward.threadId}`))
        : null
    const copiedPdf = forwardCopy?.messages.at(-1)?.attachments[0]
    const copiedBytes = copiedPdf
        ? Buffer.from(await (await fetch(`${BASE}${copiedPdf.url}`)).arrayBuffer())
        : null
    check(
        'a forward carries the PDF, byte for byte',
        forwarded.mail?.attachments[0]?.filename === 'invoice.pdf' &&
            forwarded.mail.attachments[0].disposition === 'attachment' &&
            forwarded.mail.attachments[0].size === PDF.length &&
            copiedBytes?.equals(PDF) === true,
        forwarded.mail?.attachments
    )
    const strayFile = await owner.post('/v1/send', {
        ...sendOf(content({ subject: 'Fwd: with a stray file' }), randomUUID()),
        context: { kind: 'forward', messageId: original.id, attachmentIds: [pdf.id, '999999'] },
    })
    check(
        'a forward refuses a file that the original message does not have',
        refused(strayFile, 422, 'upload_missing') &&
            (await sentMail('Fwd: with a stray file')).count === 0,
        strayFile.body
    )

    const blockedId = randomUUID()
    const blocked = content({
        subject: 'To a stranger',
        to: [
            { name: 'Bob', address: 'bob@sender.test' },
            { name: '', address: STRANGER },
        ],
    })
    await owner.put(`/v1/drafts/${blockedId}`, { rev: 0, content: blocked })
    const refusal = await owner.post('/v1/send', {
        idempotencyKey: blockedId,
        from: blocked.from,
        to: blocked.to,
        cc: [],
        bcc: [],
        subject: blocked.subject,
        text: blocked.text,
        uploads: [],
        context: { kind: 'new' },
    })
    const error = parsed(apiErrorSchema, refusal)?.error
    check(
        'a recipient that is not verified is refused, and named',
        refusal.status === 422 &&
            error?.code === 'recipient_not_verified' &&
            JSON.stringify(error.recipients) === JSON.stringify([STRANGER]),
        refusal.body
    )
    check(
        'the draft stays for another try',
        parsed(draftSchema, await owner.get(`/v1/drafts/${blockedId}`))?.content.subject ===
            'To a stranger'
    )
    check(
        'the mailbox remembers the refused recipient',
        JSON.stringify(parsed(recipientsSchema, await owner.get('/v1/recipients'))?.refused) ===
            JSON.stringify([STRANGER])
    )
    check(
        "a member does not see the refusals of another person's address",
        parsed(recipientsSchema, await member.get('/v1/recipients'))?.refused.length === 0
    )
    check('a draft is deleted', (await owner.delete(`/v1/drafts/${blockedId}`)).status === 204)
    check(
        'and is gone from the list',
        (parsed(draftListSchema, await owner.get('/v1/drafts'))?.drafts ?? []).every(
            (draft) => draft.id !== blockedId
        )
    )

    const samFileId = await upload(member, PDF, 'application/pdf')
    const samPublicId = randomUUID()
    await member.put(`/v1/drafts/${samPublicId}`, {
        rev: 0,
        content: content({
            from: shop,
            subject: 'Left for the team',
            files: [
                {
                    id: samFileId,
                    filename: 'notes.pdf',
                    mimeType: 'application/pdf',
                    size: PDF.length,
                    inline: false,
                },
            ],
        }),
        visibility: 'public',
    })
    const samPersonalId = randomUUID()
    await member.put(`/v1/drafts/${samPersonalId}`, {
        rev: 0,
        content: content({ from: shop, subject: "Sam's own" }),
    })
    const removal = await owner.delete(`/v1/people/${created.id}`)
    const left = parsed(draftSchema, await owner.get(`/v1/drafts/${samPublicId}`))
    const leftFile = await fetch(`${BASE}/v1/uploads/${samFileId}`, { headers: owner.auth })
    check(
        "a removed person's public drafts stay for the others, with their files",
        removal.status === 204 &&
            left?.author.kind === 'removed' &&
            left.content.subject === 'Left for the team' &&
            leftFile.status === 200 &&
            Buffer.from(await leftFile.arrayBuffer()).equals(PDF),
        { removal: removal.status, left, file: leftFile.status }
    )
    check(
        'and their personal drafts are deleted',
        parsed(
            draftSavedSchema,
            await owner.put(`/v1/drafts/${samPersonalId}`, { rev: 0, content: content() })
        )?.rev === 1
    )

    await faults({ failWritesPrefix: 'body/', holdReadsPrefix: null })
    const beforeErase = parsed(
        sendResultSchema,
        await owner.post('/v1/send', sendOf(content({ subject: 'Before the erase' }), randomUUID()))
    )
    const erased = await owner.post('/v1/storage/erase')
    await faults({ failWritesPrefix: null, holdReadsPrefix: null })
    await runAlarm()
    check(
        'erasing the files also drops the texts that wait for R2',
        erased.status === 200 &&
            beforeErase !== null &&
            !(await inBucket(`body/${beforeErase.messageId}.txt`)),
        beforeErase
    )
    const pdfGone = await owner.post('/v1/send', {
        ...sendOf(content({ subject: 'Fwd: after the erase' }), randomUUID()),
        context: { kind: 'forward', messageId: original.id, attachmentIds: [pdf.id] },
    })
    check(
        'a forward refuses a file of the original that the bucket no longer has',
        erased.status === 200 &&
            refused(pdfGone, 422, 'upload_missing') &&
            (await sentMail('Fwd: after the erase')).count === 0,
        pdfGone.body
    )
}

try {
    await main()
} finally {
    worker.stop()
}
finish()
