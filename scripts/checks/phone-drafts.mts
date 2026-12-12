// Usage: npm run dev, then node scripts/checks/phone-drafts.mts. The check tells what to do on the
// phone, and waits.
import { threadPageSchema } from '@flaremail/worker/contract'
import * as z from 'zod/mini'
import { APP, check, eventually, finish, shows, withBrowser } from './kit.mts'
import {
    acceptInvitation,
    asOwner,
    deliver,
    drafts,
    newMember,
    ownerAsAuthor,
    type Sent,
    sentOnce,
    signIn,
    startNew,
    typeAtEnd,
} from './mailbox.mts'

const run = Date.now() % 100_000
const TO = 'bob@sender.test'
const FROM = 'hello@example.test'
const MEMBER = 'Drafts member'
const SUBJECTS = {
    reply: `Reply draft ${run}`,
    phoneReply: `Phone reply ${run}`,
    phone: `Phone draft ${run}`,
    web: `Web draft ${run}`,
    phoneShared: `Shared on the phone ${run}`,
    webShared: `Shared in the web app ${run}`,
}
const PHONE_WAIT = 20 * 60_000

const draftWith = async (subject: string) =>
    (await drafts()).find((draft) => draft.content.subject === subject)

const hasBoth = (mail: Sent | null, first: string, second: string) =>
    Boolean(mail?.text?.includes(first) && mail.text.includes(second))

const gone = (subject: string) => eventually(async () => (await draftWith(subject)) === undefined)

async function conversationWith(subject: string) {
    let id: string | undefined
    await eventually(async () => {
        const page = threadPageSchema.parse(await asOwner('GET', `/v1/search?q=${run}`))
        id = page.threads.find((thread) => thread.subject === subject)?.id
        return id !== undefined
    })
    if (id === undefined) throw new Error(`No conversation has the subject "${subject}"`)
    return id
}

const replyIn = async (thread: string, words: string) =>
    (await drafts()).some(
        (draft) => draft.threadId === thread && draft.content.text.includes(words)
    )

const peopleSchema = z.array(z.object({ id: z.string(), name: z.string() }))
for (const person of peopleSchema.parse(await asOwner('GET', '/v1/people'))) {
    if (person.name === MEMBER) await asOwner('DELETE', `/v1/people/${person.id}`)
}

await deliver({ from: TO, to: FROM, subject: SUBJECTS.reply })
await deliver({ from: TO, to: FROM, subject: SUBJECTS.phoneReply })
const replyThread = await conversationWith(SUBJECTS.reply)
const phoneReplyThread = await conversationWith(SUBJECTS.phoneReply)

await withBrowser(async (browser) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    await signIn(page)
    await page.goto(`${APP}/inbox/${replyThread}`)
    await page.getByRole('button', { name: 'Reply', exact: true }).click()
    const reply = page.getByRole('region', { name: 'Reply' })
    const message = reply.getByRole('textbox', { name: 'Message' })
    await eventually(() => message.evaluate((element) => element === document.activeElement))
    await page.keyboard.type('Reply started in the web app.')
    await eventually(() => replyIn(replyThread, 'Reply started in the web app.'), 15_000)
    await reply.getByRole('button', { name: 'Save and close' }).click()
    await context.close()
})

console.log(
    `On the phone, in the account ${FROM}, open the conversation "${SUBJECTS.reply}". Under its message, open the draft, add " Finished on the phone." to its text, and send it.`
)
check(
    'a reply that the web app started opens in its conversation on the phone, and goes out with the words of both',
    hasBoth(
        await sentOnce(`Re: ${SUBJECTS.reply}`, PHONE_WAIT),
        'Reply started in the web app.',
        'Finished on the phone.'
    )
)
check('and the draft leaves the mailbox', await gone(`Re: ${SUBJECTS.reply}`))

console.log(
    `On the phone, open the conversation "${SUBJECTS.phoneReply}", tap Reply and then Reply, and write "Reply started on the phone." Then tap Cancel, and Save Draft.`
)
await eventually(() => replyIn(phoneReplyThread, 'Reply started on the phone.'), PHONE_WAIT)
console.log(
    'Back in that conversation, open the draft under its message, add " Finished on the phone." to its text, and send it.'
)
check(
    "the phone's own reply opens from its conversation, and goes out with the words of both",
    hasBoth(
        await sentOnce(`Re: ${SUBJECTS.phoneReply}`, PHONE_WAIT),
        'Reply started on the phone.',
        'Finished on the phone.'
    )
)
check('and the draft leaves the mailbox', await gone(`Re: ${SUBJECTS.phoneReply}`))

console.log(
    `On the phone, in the account hello@example.test, write a new message to ${TO}, with the subject "${SUBJECTS.phone}" and the text "Started on the phone." Then tap Cancel, and Save Draft.`
)
check(
    'a draft from the phone is kept in the mailbox',
    await eventually(
        async () =>
            (await draftWith(SUBJECTS.phone))?.content.text.includes('Started on the phone.') ??
            false,
        PHONE_WAIT
    )
)

await withBrowser(async (browser) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    await signIn(page)
    await page.goto(`${APP}/drafts`)
    await page.getByRole('button', { name: new RegExp(SUBJECTS.phone, 'u') }).click()
    const opened = page.getByRole('dialog', { name: SUBJECTS.phone })
    check('the web app opens it', await shows(opened.getByText('Started on the phone.')))
    await typeAtEnd(
        page,
        opened.getByRole('textbox', { name: 'Message' }),
        ' Finished in the web app.'
    )
    await opened.getByRole('button', { name: 'Send', exact: true }).click()
    check(
        "the web app sends the phone's draft, with the words of both",
        hasBoth(await sentOnce(SUBJECTS.phone), 'Started on the phone.', 'Finished in the web app.')
    )
    check('and the draft leaves the mailbox', await gone(SUBJECTS.phone))

    const started = await startNew(page, { to: TO, subject: SUBJECTS.web })
    await typeAtEnd(
        page,
        started.getByRole('textbox', { name: 'Message' }),
        'Started in the web app.'
    )
    await eventually(
        async () =>
            (await draftWith(SUBJECTS.web))?.content.text.includes('Started in the web app.') ??
            false,
        15_000
    )
    await started.getByRole('button', { name: 'Save and close' }).click()
    await context.close()
})

console.log(
    `On the phone, open Drafts, open "${SUBJECTS.web}", add " Finished on the phone." at the end of the text, and send it.`
)
check(
    "the phone sends the web app's draft, with the words of both",
    hasBoth(
        await sentOnce(SUBJECTS.web, PHONE_WAIT),
        'Started in the web app.',
        'Finished on the phone.'
    )
)
check('and the draft leaves the mailbox', await gone(SUBJECTS.web))

console.log(
    `On the phone, write a new message to ${TO}, with the subject "${SUBJECTS.phoneShared}" and the text "Shared on the phone." Tap "Cc/Bcc, From", set "Visible to" to "Everyone with ${FROM}", then tap Cancel, and Save Draft.`
)
await eventually(async () => (await draftWith(SUBJECTS.phoneShared)) !== undefined, PHONE_WAIT)
check(
    'a draft that the phone shares is kept for everyone with its address',
    await eventually(
        async () => (await draftWith(SUBJECTS.phoneShared))?.visibility === 'public',
        60_000
    )
)

const member = await newMember({ name: MEMBER, username: `drafts-${run}`, addresses: [FROM] })
await withBrowser(async (browser) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    await acceptInvitation(page, member.link)
    await page.goto(`${APP}/drafts`)
    const row = page.getByRole('button', { name: new RegExp(SUBJECTS.phoneShared, 'u') })
    check(
        'a member with the address finds it in the web app, as shared by the owner',
        await shows(row.getByText(await ownerAsAuthor(), { exact: true }))
    )
    await row.click()
    const opened = page.getByRole('dialog', { name: SUBJECTS.phoneShared })
    await typeAtEnd(
        page,
        opened.getByRole('textbox', { name: 'Message' }),
        ' Finished by a member.'
    )
    await opened.getByRole('button', { name: 'Send', exact: true }).click()
    check(
        'the member sends it, with the words of both',
        hasBoth(
            await sentOnce(SUBJECTS.phoneShared),
            'Shared on the phone.',
            'Finished by a member.'
        )
    )
    check('and the draft leaves the mailbox', await gone(SUBJECTS.phoneShared))

    const started = await startNew(page, { to: TO, subject: SUBJECTS.webShared })
    await typeAtEnd(page, started.getByRole('textbox', { name: 'Message' }), 'Shared by a member.')
    await started.getByRole('combobox', { name: 'Who sees this draft' }).selectOption('public')
    await eventually(
        async () => (await draftWith(SUBJECTS.webShared))?.visibility === 'public',
        15_000
    )
    await started.getByRole('button', { name: 'Save and close' }).click()
    await context.close()
})

console.log(
    `On the phone, open Drafts, where "${SUBJECTS.webShared}" is shared by ${MEMBER}. Open it, add " Finished on the phone." at the end of the text, and send it.`
)
check(
    'the phone sends a draft that a member shared, with the words of both',
    hasBoth(
        await sentOnce(SUBJECTS.webShared, PHONE_WAIT),
        'Shared by a member.',
        'Finished on the phone.'
    )
)
check('and the draft leaves the mailbox', await gone(SUBJECTS.webShared))
await asOwner('DELETE', `/v1/people/${member.id}`)
finish()
