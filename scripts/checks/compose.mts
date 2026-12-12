// Usage: npm run dev, then node scripts/checks/compose.mts [part …]
import {
    bodySchema,
    type DraftContent,
    threadDetailSchema,
    threadPageSchema,
} from '@flaremail/worker/contract'
import type { Browser, Locator, Page } from 'playwright-core'
import * as z from 'zod/mini'
import { APP, check, eventually, finish, MAIL, SETUP_URL, shows, withBrowser } from './kit.mts'
import {
    acceptInvitation,
    asOwner,
    composeWindow,
    deliverRaw,
    drafts,
    newMember,
    ownerAsAuthor,
    type Sent,
    sentOnce,
    sentWith,
    signIn,
    startNew,
    typeAtEnd,
} from './mailbox.mts'

const run = Date.now() % 100_000
const ME = 'me@example.test'
const TAGGED = 'me+event@example.test'
const SEND_WAIT_MS = 15_000
const UNDO_WAIT_MS = 7000
const PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PNG = Buffer.from(PNG_BASE64, 'base64')
const FILE_SOURCE = /src="(\/v1\/files\/[^"]+)"/u
const PDF = Buffer.from(`%PDF-1.4\n% an invoice for the compose check ${run}\n%%EOF\n`)
const SUBJECTS = {
    rich: `Rich hello ${run}`,
    invoice: `Invoice ${run}`,
    undo: `Undo check ${run}`,
    offline: `Offline check ${run}`,
    shared: `Shared draft ${run}`,
    refused: `Refused check ${run}`,
    contact: `Contact us ${run}`,
    team: `Team draft ${run}`,
    session: `Owner secret ${run}`,
    conflict: `Older copy ${run}`,
    undoConflict: `Changed during undo ${run}`,
    copies: `Other copies ${run}`,
    leftover: `Leftover text ${run}`,
    closeUpload: `Closed while uploading ${run}`,
    closeSave: `Closed while saving ${run}`,
    reload: `Reloaded ${run}`,
    twice: `Reply twice ${run}`,
    waiting: `Waiting saves ${run}`,
    discard: `Failed discard ${run}`,
    tags: `Own tag ${run}`,
    unsaved: `Never saved ${run}`,
}
const MEMBER = 'Compose member'
const SESSION_MEMBER = 'Session member'

function header(mail: Sent | null, name: string) {
    const found = Object.entries(mail?.headers ?? {}).find(
        ([key]) => key.toLowerCase() === name.toLowerCase()
    )
    return found?.[1]
}

async function messageWith(subject: string) {
    const page = threadPageSchema.parse(await asOwner('GET', `/v1/search?q=${run}`))
    const details = await Promise.all(
        page.threads.map(async (thread) =>
            threadDetailSchema.parse(await asOwner('GET', `/v1/threads/${thread.id}`))
        )
    )
    for (const detail of details) {
        const message = detail.messages.find((each) => each.subject === subject)
        if (message) return { detail, message }
    }
    return null
}

async function fileBytes(path: string) {
    const response = await fetch(`${MAIL}${path.replaceAll('&amp;', '&')}`)
    return Buffer.from(await response.arrayBuffer())
}

function hasFocus(locator: Locator) {
    return eventually(() => locator.evaluate((element) => element === document.activeElement))
}

function waitForToast(page: Page, text: string) {
    return shows(page.getByRole('status').filter({ hasText: text }))
}

async function openConversation(page: Page, subject: string) {
    const found = await messageWith(subject)
    await page.goto(`${APP}/inbox/${found?.detail.thread.id}`)
    await page.getByRole('list', { name: 'Messages' }).waitFor()
}

function draftSaved(words: string) {
    return eventually(
        async () => (await drafts()).some((draft) => draft.content.text.includes(words)),
        SEND_WAIT_MS
    )
}

async function signedInPage(browser: Browser, problems: string[], invitation?: string) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    context.on('weberror', (error) => problems.push(error.error().message))
    const page = await context.newPage()
    if (invitation) await acceptInvitation(page, invitation)
    else await signIn(page)
    return page
}

async function ownerDraft(subject: string) {
    return (await drafts()).find((draft) => draft.content.subject === subject)
}

async function pasteImage(editor: Locator) {
    await editor.evaluate((element, base64) => {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
        const data = new DataTransfer()
        data.items.add(new File([bytes], 'dot.png', { type: 'image/png' }))
        element.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
        )
    }, PNG_BASE64)
}

const messageBox = (scope: Locator) => scope.getByRole('textbox', { name: 'Message' })

async function slowDown(page: Page, url: string, method: string, ms: number) {
    await page.route(url, async (route) => {
        if (route.request().method() === method) {
            await new Promise((resolve) => setTimeout(resolve, ms))
        }
        await route.fallback()
    })
}

async function changeElsewhere(subject: string, change: Partial<DraftContent>) {
    const draft = await ownerDraft(subject)
    if (!draft) throw new Error(`The mailbox has no draft "${subject}"`)
    await asOwner('PUT', `/v1/drafts/${draft.id}`, {
        rev: draft.rev,
        content: { ...draft.content, ...change },
    })
}

async function deleteOwnerDraft(subject: string) {
    const draft = await ownerDraft(subject)
    if (draft) await asOwner('DELETE', `/v1/drafts/${draft.id}`)
}

const peopleSchema = z.array(z.object({ id: z.string(), name: z.string() }))
for (const person of peopleSchema.parse(await asOwner('GET', '/v1/people'))) {
    if (person.name === MEMBER || person.name === SESSION_MEMBER) {
        await asOwner('DELETE', `/v1/people/${person.id}`)
    }
}
for (const draft of await drafts()) {
    if (draft.content.subject.startsWith('Team draft ')) {
        await asOwner('DELETE', `/v1/drafts/${draft.id}`)
    }
}

await deliverRaw(
    'alice@sender.test',
    ME,
    new TextEncoder().encode(
        [
            'From: Alice <alice@sender.test>',
            `To: Me <${ME}>`,
            'Cc: Carol <carol@sender.test>',
            `Subject: ${SUBJECTS.invoice}`,
            `Message-ID: <invoice-${run}@sender.test>`,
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
)
await deliverRaw(
    'shop@sender.test',
    ME,
    new TextEncoder().encode(
        [
            'From: Shop <shop@sender.test>',
            `To: <${ME}>`,
            `Subject: ${SUBJECTS.contact}`,
            `Message-ID: <contact-${run}@sender.test>`,
            'Content-Type: text/html; charset=utf-8',
            '',
            '<p>Questions? <a href="mailto:carol@sender.test?subject=Hi%20there">Write to us</a>.</p>',
            '',
        ].join('\r\n')
    )
)
for (const { subject, to } of [
    { subject: SUBJECTS.tags, to: TAGGED },
    { subject: SUBJECTS.twice, to: ME },
]) {
    // biome-ignore lint/performance/noAwaitInLoops: one delivery at a time
    await deliverRaw(
        'alice@sender.test',
        to,
        new TextEncoder().encode(
            [
                'From: Alice <alice@sender.test>',
                `To: <${to}>`,
                'Cc: Carol <carol@sender.test>',
                `Subject: ${subject}`,
                `Message-ID: <${subject.replaceAll(' ', '-')}@sender.test>`,
                'Content-Type: text/plain; charset=utf-8',
                '',
                'A message to answer.',
                '',
            ].join('\r\n')
        )
    )
}
await eventually(async () => (await messageWith(SUBJECTS.twice)) !== null)

async function basics(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)

    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.rich })
    const editor = window.getByRole('textbox', { name: 'Message' })
    await editor.click()
    await page.keyboard.type('Hello ')
    await page.keyboard.press('ControlOrMeta+b')
    await page.keyboard.type('Bob')
    await page.keyboard.press('ControlOrMeta+b')
    await page.keyboard.press('Enter')
    await window.getByRole('button', { name: 'Bulleted list' }).click()
    await page.keyboard.type('one')
    await page.keyboard.press('Enter')
    await page.keyboard.type('two')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await pasteImage(editor)
    check('a pasted image shows in the text', await shows(editor.locator('img[src^="blob:"]')))
    const send = window.getByRole('button', { name: 'Send', exact: true })
    check('Send waits for the image to upload', await eventually(() => send.isEnabled()))
    await send.click()
    check('Send offers Undo while it waits', await waitForToast(page, 'Sending…'))
    const rich = await sentOnce(SUBJECTS.rich)
    const inline = rich?.attachments[0]
    check(
        'the message goes out with its bold text, its list, and the image in the text',
        rich?.html?.includes('<strong>Bob</strong>') === true &&
            rich.html.includes('<li') &&
            rich.html.includes('src="cid:') &&
            inline?.disposition === 'inline' &&
            inline.contentType === 'image/png' &&
            inline.size === PNG.length,
        rich
    )
    check(
        'and with a text form for readers without HTML, with the list marked',
        rich?.text?.includes('Hello Bob\n* one\n* two') === true,
        rich?.text
    )
    check('the app says it went', await waitForToast(page, 'Message sent.'))
    const richMessage = (await messageWith(SUBJECTS.rich))?.message
    await page.getByRole('status').getByRole('button', { name: 'View message' }).click()
    check(
        'and View message opens it in Sent',
        await page.waitForURL(`${APP}/sent/${richMessage?.threadId}`, { timeout: 10_000 }).then(
            () => true,
            () => false
        ),
        page.url()
    )
    const richBody = richMessage
        ? bodySchema.parse(await asOwner('GET', `/v1/messages/${richMessage.id}/body`))
        : null
    const shown = richBody?.kind === 'html' ? richBody.html.match(FILE_SOURCE)?.[1] : null
    check(
        'the sent copy shows the image, byte for byte',
        shown ? (await fileBytes(shown)).equals(PNG) : false,
        richBody
    )
    check(
        'a sent draft leaves the drafts',
        (await drafts()).every((draft) => draft.content.subject !== SUBJECTS.rich)
    )

    await openConversation(page, SUBJECTS.invoice)
    await page.getByRole('button', { name: 'Reply all' }).click()
    const reply = page.getByRole('region', { name: 'Reply' })
    check(
        'a reply opens under the conversation, ready to write in',
        await hasFocus(reply.getByRole('textbox', { name: 'Message' }))
    )
    await page.keyboard.type('Thanks, all.')
    await reply.getByRole('button', { name: 'Send', exact: true }).click()
    const answered = await sentOnce(`Re: ${SUBJECTS.invoice}`)
    check(
        'a reply to all goes to the sender, with the others in copy',
        answered?.to.some((address) => address.includes('alice@sender.test')) === true &&
            answered.cc?.some((address) => address.includes('carol@sender.test')) === true,
        answered
    )
    check(
        'and it is threaded with the message it answers',
        header(answered, 'In-Reply-To') === `<invoice-${run}@sender.test>` &&
            header(answered, 'References')?.includes(`<invoice-${run}@sender.test>`) === true,
        answered?.headers
    )
    check(
        'with the words above the quote, and "> " before the quote in the text form',
        answered?.text?.startsWith('Thanks, all.') === true &&
            answered.text.includes('> The invoice is attached.') &&
            answered.html?.includes('<blockquote') === true,
        answered
    )

    await openConversation(page, SUBJECTS.invoice)
    const original = page.getByRole('list', { name: 'Messages' }).getByRole('listitem').first()
    const folded = original.getByRole('button', { expanded: false })
    if ((await folded.count()) > 0) await folded.click()
    await original.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Forward' }).click()
    const forward = page.getByRole('region', { name: 'Forward' })
    check(
        'a forward lists the PDF that it sends on',
        await shows(forward.getByRole('list', { name: 'Files' }).getByText('invoice.pdf'))
    )
    check(
        'and starts in the To field',
        await hasFocus(forward.getByRole('combobox', { name: 'To' }))
    )
    await page.keyboard.type('bob@sender.test')
    await page.keyboard.press('Enter')
    await forward.getByRole('button', { name: 'Send', exact: true }).click()
    const forwarded = await sentOnce(`Fwd: ${SUBJECTS.invoice}`)
    const copied = (await messageWith(`Fwd: ${SUBJECTS.invoice}`))?.message.attachments.find(
        (attachment) => attachment.filename === 'invoice.pdf'
    )
    check(
        'the forward carries the PDF, byte for byte',
        forwarded?.attachments.some(
            (attachment) => attachment.filename === 'invoice.pdf' && attachment.size === PDF.length
        ) === true && (copied ? (await fileBytes(copied.url)).equals(PDF) : false),
        { sent: forwarded?.attachments, copied }
    )

    const undoWindow = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.undo })
    await undoWindow.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
    await page.waitForTimeout(6500)
    const undone = page.getByRole('dialog', { name: SUBJECTS.undo })
    check(
        'Undo within five seconds sends nothing, and the message opens again',
        (await sentWith(SUBJECTS.undo)).count === 0 && (await shows(undone))
    )
    await undone.getByRole('button', { name: 'Discard draft' }).click()

    const offline = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.offline })
    await page.route('**/v1/**', (route) => route.abort('connectionrefused'))
    await offline.getByRole('button', { name: 'Send', exact: true }).click()
    const offlineWindow = page.getByRole('dialog', { name: SUBJECTS.offline })
    check(
        'a send that cannot reach the mailbox keeps the draft open, and says why',
        await shows(offlineWindow.getByRole('alert').filter({ hasText: 'cannot be reached' })),
        await offlineWindow.textContent().catch(() => null)
    )
    await page.unroute('**/v1/**')
    await offlineWindow.getByRole('button', { name: 'Send', exact: true }).click()
    await sentOnce(SUBJECTS.offline)
    await page.waitForTimeout(2000)
    check('sending it again delivers it once', (await sentWith(SUBJECTS.offline)).count === 1)

    await page.route('**/v1/send', (route) =>
        route.fulfill({
            status: 422,
            contentType: 'application/json',
            body: JSON.stringify({
                error: {
                    code: 'recipient_not_verified',
                    message: 'email to stranger@sender.test not allowed',
                    cloudflareCode: 'E_RECIPIENT_NOT_ALLOWED',
                    recipients: ['stranger@sender.test'],
                },
            }),
        })
    )
    const refused = await startNew(page, { to: 'stranger@sender.test', subject: SUBJECTS.refused })
    await refused.getByRole('button', { name: 'Send', exact: true }).click()
    const refusedWindow = page.getByRole('dialog', { name: SUBJECTS.refused })
    const verify = refusedWindow.getByRole('link', { name: 'Verify in the setup app' })
    check(
        'a refused recipient is named and marked, with a link to verify it',
        (await shows(
            refusedWindow
                .getByRole('alert')
                .filter({ hasText: 'stranger@sender.test is not verified' })
        )) &&
            (await refusedWindow.getByLabel('Refused before').count()) === 1 &&
            (await verify.getAttribute('href')) ===
                `${SETUP_URL}/recipients?address=stranger%40sender.test`
    )
    await page.unroute('**/v1/send')
    await refusedWindow.getByRole('button', { name: 'Discard draft' }).click()

    await openConversation(page, SUBJECTS.contact)
    await page
        .locator('iframe')
        .last()
        .contentFrame()
        .getByRole('link', { name: 'Write to us' })
        .click()
    const mailto = page.getByRole('dialog', { name: 'Hi there' })
    check(
        'a mailto: link in mail opens a new message to its address',
        (await shows(mailto)) && (await mailto.getByText('carol@sender.test').count()) > 0
    )
    await mailto.getByRole('button', { name: 'Discard draft' }).click()

    const shared = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.shared })
    await typeAtEnd(
        page,
        shared.getByRole('textbox', { name: 'Message' }),
        'Started in the first profile.'
    )
    await draftSaved('first profile')
    await shared.getByRole('button', { name: 'Save and close' }).click()
    const other = await signedInPage(browser, problems)
    await other.goto(`${APP}/drafts`)
    await other.getByRole('button', { name: new RegExp(SUBJECTS.shared, 'u') }).click()
    const there = other.getByRole('dialog', { name: SUBJECTS.shared })
    check(
        'a draft made in one browser profile opens in another',
        await shows(there.getByText('Started in the first profile.'))
    )
    await page.goto(`${APP}/drafts`)
    await page.getByRole('button', { name: new RegExp(SUBJECTS.shared, 'u') }).click()
    const here = page.getByRole('dialog', { name: SUBJECTS.shared })
    await shows(here.getByText('Started in the first profile.'))
    await typeAtEnd(
        other,
        there.getByRole('textbox', { name: 'Message' }),
        ' Changed in the second.'
    )
    await draftSaved('in the second')
    await typeAtEnd(page, here.getByRole('textbox', { name: 'Message' }), ' Changed in the first.')
    check(
        'a change in both asks which to keep',
        await shows(here.getByRole('status').filter({ hasText: 'changed on another device' }))
    )
    await here.getByRole('button', { name: 'Use the other version' }).click()
    check(
        'and the other version can replace this one',
        await shows(here.getByText('Changed in the second.'))
    )
    await here.getByRole('button', { name: 'Discard draft' }).click()

    const team = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.team })
    const teamEditor = team.getByRole('textbox', { name: 'Message' })
    await typeAtEnd(page, teamEditor, 'Written by the owner.')
    await pasteImage(teamEditor)
    const sharing = team.getByRole('combobox', { name: 'Who sees this draft' })
    check(
        'a new draft is for its author only',
        (await sharing.inputValue().catch(() => null)) === 'personal'
    )
    await eventually(() => team.getByRole('button', { name: 'Send', exact: true }).isEnabled())
    await sharing.selectOption('public')
    check(
        'its author shares it with everyone who has its address, with its image',
        await eventually(async () => {
            const saved = await ownerDraft(SUBJECTS.team)
            return saved?.visibility === 'public' && saved.content.files.length === 1
        }, SEND_WAIT_MS)
    )
    await team.getByRole('button', { name: 'Save and close' }).click()
    const from = (await ownerDraft(SUBJECTS.team))?.content.from.address ?? ME
    const member = await newMember({ name: MEMBER, username: `compose-${run}`, addresses: [from] })
    const teammate = await signedInPage(browser, problems, member.link)
    await teammate.goto(`${APP}/drafts`)
    const row = teammate.getByRole('button', { name: new RegExp(SUBJECTS.team, 'u') })
    check(
        'the member, who has the address, finds it in Drafts as shared by its author',
        await shows(row.getByText(await ownerAsAuthor(), { exact: true }))
    )
    await row.click()
    const theirs = teammate.getByRole('dialog', { name: SUBJECTS.team })
    const theirEditor = theirs.getByRole('textbox', { name: 'Message' })
    check(
        'it opens for the member with its image',
        await eventually(() =>
            theirEditor
                .locator('img')
                .evaluate(
                    (image) =>
                        image instanceof HTMLImageElement &&
                        image.complete &&
                        image.naturalWidth > 0
                )
                .catch(() => false)
        )
    )
    check(
        'and only its author can make it personal again',
        (await theirs.getByRole('combobox', { name: 'Who sees this draft' }).count()) === 0
    )
    await typeAtEnd(teammate, theirEditor, ' Changed by the member.')
    check('the member changes it, and the owner gets the change', await draftSaved('the member'))
    await page.goto(`${APP}/drafts`)
    await page.getByRole('button', { name: new RegExp(SUBJECTS.team, 'u') }).click()
    const mine = page.getByRole('dialog', { name: SUBJECTS.team })
    await shows(mine.getByText('Changed by the member.'))
    await mine.getByRole('combobox', { name: 'Who sees this draft' }).selectOption('personal')
    await eventually(async () => (await ownerDraft(SUBJECTS.team))?.visibility === 'personal')
    await typeAtEnd(teammate, theirEditor, ' Too late.')
    check(
        "when its author makes it personal, the member's open copy says it is no longer shared",
        await shows(theirs.getByRole('status').filter({ hasText: 'no longer shared with you' }))
    )
    await theirs.getByRole('status').getByRole('button', { name: 'Close' }).click()
    await teammate.goto(`${APP}/drafts`)
    await teammate
        .getByRole('list', { name: 'Drafts' })
        .or(teammate.getByText('You have no drafts.'))
        .waitFor()
    check(
        "and it leaves the member's drafts",
        (await teammate.getByRole('button', { name: new RegExp(SUBJECTS.team, 'u') }).count()) === 0
    )
    await mine.getByRole('button', { name: 'Discard draft' }).click()
    await asOwner('DELETE', `/v1/people/${member.id}`)
    await teammate.context().close()
    await other.context().close()
    await page.context().close()
}

async function nextPerson(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.session })
    await typeAtEnd(page, messageBox(window), 'Owner secret plan.')
    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
    await page.getByRole('button', { name: 'Compose' }).waitFor({ state: 'detached' })
    check(
        'signing out saves the open draft first',
        await eventually(
            async () =>
                (await ownerDraft(SUBJECTS.session))?.content.text.includes(
                    'Owner secret plan.'
                ) === true,
            SEND_WAIT_MS
        )
    )
    const member = await newMember({
        name: SESSION_MEMBER,
        username: `session-${run}`,
        addresses: [ME],
    })
    await acceptInvitation(page, member.link)
    await page.getByRole('button', { name: 'Compose' }).waitFor()
    const kept = await page.evaluate(() => Object.values(sessionStorage).join(' '))
    check(
        "the next person on the same tab gets nothing of the last person's open draft",
        (await page.getByRole('dialog', { name: SUBJECTS.session }).count()) === 0 &&
            !kept.includes('Owner secret plan.'),
        kept.slice(0, 300)
    )
    await asOwner('DELETE', `/v1/people/${member.id}`)
    await deleteOwnerDraft(SUBJECTS.session)
    await page.context().close()
}

async function olderCopy(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.conflict })
    await typeAtEnd(page, messageBox(window), 'Version one.')
    await draftSaved('Version one.')
    await changeElsewhere(SUBJECTS.conflict, { text: 'Version two.', html: '<p>Version two.</p>' })
    await typeAtEnd(page, messageBox(window), ' Edited here.')
    await shows(window.getByRole('status').filter({ hasText: 'changed on another device' }))
    const send = window.getByRole('button', { name: 'Send', exact: true })
    if (await send.isEnabled()) await send.click()
    await page.waitForTimeout(UNDO_WAIT_MS)
    check(
        'while a conflict shows, Send sends nothing, and the newer version stays',
        (await sentWith(SUBJECTS.conflict)).count === 0 &&
            (await ownerDraft(SUBJECTS.conflict))?.content.text === 'Version two.'
    )
    await deleteOwnerDraft(SUBJECTS.conflict)

    const during = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.undoConflict })
    await typeAtEnd(page, messageBox(during), 'Before the send.')
    await draftSaved('Before the send.')
    await during.getByRole('button', { name: 'Send', exact: true }).click()
    await page.waitForTimeout(1500)
    await changeElsewhere(SUBJECTS.undoConflict, {
        text: 'Changed during the undo.',
        html: '<p>Changed during the undo.</p>',
    })
    const told = await shows(
        page
            .getByRole('dialog', { name: SUBJECTS.undoConflict })
            .getByRole('status')
            .filter({ hasText: 'changed on another device' })
    )
    check(
        'a change on another device during Undo stops the send, keeps the newer version, and says so',
        told &&
            (await sentWith(SUBJECTS.undoConflict)).count === 0 &&
            (await ownerDraft(SUBJECTS.undoConflict))?.content.text === 'Changed during the undo.',
        { told }
    )
    await deleteOwnerDraft(SUBJECTS.undoConflict)
    await page.context().close()
}

async function otherCopies(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.copies })
    await typeAtEnd(page, messageBox(window), 'Without a Bcc.')
    await draftSaved('Without a Bcc.')
    await changeElsewhere(SUBJECTS.copies, { bcc: [{ name: '', address: 'hidden@sender.test' }] })
    await typeAtEnd(page, messageBox(window), ' Edited here.')
    await window.getByRole('button', { name: 'Use the other version' }).click()
    check(
        'after "Use the other version", a Bcc that the other version added shows',
        await shows(window.getByRole('button', { name: 'Remove hidden@sender.test' }))
    )
    await deleteOwnerDraft(SUBJECTS.copies)
    await page.context().close()
}

async function leftoverText(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.leftover })
    const to = window.getByRole('combobox', { name: 'To' })
    await to.pressSequentially('anne@')
    await window.getByRole('button', { name: 'Send', exact: true }).click()
    await page.waitForTimeout(UNDO_WAIT_MS)
    check(
        'text in a recipient field that is not an address stops Send, and the field gets the focus',
        (await sentWith(SUBJECTS.leftover)).count === 0 && (await hasFocus(to))
    )
    await deleteOwnerDraft(SUBJECTS.leftover)
    await page.context().close()
}

async function closeWhileUploading(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.closeUpload })
    await slowDown(page, '**/v1/uploads/*', 'PUT', 3000)
    await window.locator('input[type="file"]').setInputFiles({
        name: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(`Notes of run ${run}`),
    })
    await window.getByRole('button', { name: 'Save and close' }).click()
    check(
        '"Save and close" during an upload keeps the file in the draft',
        await eventually(
            async () => (await ownerDraft(SUBJECTS.closeUpload))?.content.files.length === 1,
            SEND_WAIT_MS
        )
    )
    await deleteOwnerDraft(SUBJECTS.closeUpload)
    await page.context().close()
}

async function closeWhileSaving(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.closeSave })
    await slowDown(page, '**/v1/drafts/*', 'PUT', 1500)
    await typeAtEnd(page, messageBox(window), 'Closed during a save.')
    await page.waitForTimeout(3000)
    await window.getByRole('button', { name: 'Save and close' }).click()
    await page.waitForTimeout(5000)
    check(
        '"Save and close" during an autosave closes the window, and the draft has the text',
        (await page.getByRole('dialog', { name: SUBJECTS.closeSave }).count()) === 0 &&
            (await ownerDraft(SUBJECTS.closeSave))?.content.text.includes(
                'Closed during a save.'
            ) === true
    )
    await deleteOwnerDraft(SUBJECTS.closeSave)
    await page.context().close()
}

async function reloadAfterEdit(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    page.on('dialog', (dialog) => dialog.accept())
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.reload })
    await typeAtEnd(page, messageBox(window), 'Typed before a reload.')
    await page.reload()
    check(
        'a reload soon after an edit still saves the draft',
        await eventually(
            async () =>
                (await ownerDraft(SUBJECTS.reload))?.content.text.includes(
                    'Typed before a reload.'
                ) === true,
            SEND_WAIT_MS
        )
    )
    await deleteOwnerDraft(SUBJECTS.reload)
    await page.context().close()
}

async function replyTwice(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    await openConversation(page, SUBJECTS.twice)
    await slowDown(page, '**/v1/settings', 'GET', 1500)
    await page.getByRole('button', { name: 'Reply', exact: true }).dblclick()
    const reply = page.getByRole('region', { name: 'Reply' })
    await hasFocus(messageBox(reply))
    await page.keyboard.type('Only one reply.')
    await reply.getByRole('button', { name: 'Send', exact: true }).click()
    await sentOnce(`Re: ${SUBJECTS.twice}`)
    await page.waitForTimeout(2000)
    check(
        'a double click on Reply opens one reply, and none is left after its send',
        (await reply.count()) === 0 &&
            (await drafts()).every((draft) => draft.content.subject !== `Re: ${SUBJECTS.twice}`)
    )
    await page.context().close()
}

async function waitingSaves(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.waiting })
    await slowDown(page, '**/v1/drafts/*', 'PUT', 7000)
    const box = messageBox(window)
    await typeAtEnd(page, box, 'One.')
    await page.waitForTimeout(3000)
    await typeAtEnd(page, box, ' Two.')
    await page.waitForTimeout(3000)
    await typeAtEnd(page, box, ' Three.')
    const saved = await eventually(
        async () =>
            (await ownerDraft(SUBJECTS.waiting))?.content.text.includes('One. Two. Three.') ===
            true,
        40_000
    )
    await page.waitForTimeout(2000)
    check(
        'changes during a slow save are saved after it, without a false conflict',
        saved &&
            (await window
                .getByRole('status')
                .filter({ hasText: 'changed on another device' })
                .count()) === 0,
        { saved }
    )
    await deleteOwnerDraft(SUBJECTS.waiting)
    await page.context().close()
}

async function failedDiscard(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.discard })
    await typeAtEnd(page, messageBox(window), 'Kept after a failed discard.')
    await draftSaved('Kept after a failed discard.')
    await page.route('**/v1/drafts/*', (route) =>
        route.request().method() === 'DELETE' ? route.abort('connectionrefused') : route.fallback()
    )
    await window.getByRole('button', { name: 'Discard draft' }).click()
    check(
        'a discard that fails says so, and the draft comes back',
        (await shows(page.getByText('Could not discard the draft'))) &&
            (await shows(page.getByRole('dialog', { name: SUBJECTS.discard })))
    )
    await deleteOwnerDraft(SUBJECTS.discard)
    await page.context().close()
}

async function ownTags(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    await openConversation(page, SUBJECTS.tags)
    await page.getByRole('button', { name: 'Reply all' }).click()
    const reply = page.getByRole('region', { name: 'Reply' })
    await shows(reply.getByRole('button', { name: 'Remove carol@sender.test' }))
    check(
        'Reply all leaves out your own address with a tag, and keeps the others',
        (await reply.getByRole('button', { name: `Remove ${TAGGED}` }).count()) === 0 &&
            (await reply.getByRole('button', { name: 'Remove carol@sender.test' }).count()) === 1
    )
    await reply.getByRole('button', { name: 'Discard draft' }).click()
    await page.context().close()
}

async function offlineNotSaved(browser: Browser, problems: string[]) {
    const page = await signedInPage(browser, problems)
    const window = await startNew(page, { to: 'bob@sender.test', subject: SUBJECTS.unsaved })
    await page.route('**/v1/**', (route) => route.abort('connectionrefused'))
    await typeAtEnd(page, messageBox(window), 'Never saved.')
    await window.getByRole('button', { name: 'Send', exact: true }).click()
    const alert = page.getByRole('dialog', { name: SUBJECTS.unsaved }).getByRole('alert')
    const shown = await shows(alert)
    const said = (await alert.textContent().catch(() => null)) ?? ''
    check(
        'offline, a failed send says that the draft is saved only when it is',
        shown && !said.includes('The draft is saved'),
        said
    )
    await page.unroute('**/v1/**')
    await page.context().close()
}

async function composeOffline(browser: Browser, problems: string[]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    context.on('weberror', (error) => problems.push(error.error().message))
    const page = await context.newPage()
    await page.clock.install()
    await signIn(page)
    await page.clock.fastForward('06:00')
    await context.setOffline(true)
    await page.getByRole('button', { name: 'Compose' }).click()
    check(
        'offline, Compose opens a new message from what the app knows',
        await shows(composeWindow(page).getByRole('combobox', { name: 'To' }))
    )
    await context.setOffline(false)
    await context.close()
}

const PARTS: Record<string, (browser: Browser, problems: string[]) => Promise<void>> = {
    basics,
    'next-person': nextPerson,
    'older-copy': olderCopy,
    'other-copies': otherCopies,
    leftover: leftoverText,
    'close-upload': closeWhileUploading,
    'close-save': closeWhileSaving,
    reload: reloadAfterEdit,
    'reply-twice': replyTwice,
    'waiting-saves': waitingSaves,
    discard: failedDiscard,
    'own-tags': ownTags,
    'offline-unsaved': offlineNotSaved,
    'compose-offline': composeOffline,
}

const chosen = process.argv.slice(2)
const unknown = chosen.filter((name) => !(name in PARTS))
if (unknown.length > 0) throw new Error(`No such part: ${unknown.join(', ')}`)

await withBrowser(async (browser) => {
    const problems: string[] = []
    for (const [name, part] of Object.entries(PARTS)) {
        if (chosen.length > 0 && !chosen.includes(name)) continue
        // biome-ignore lint/performance/noAwaitInLoops: one part at a time, as each signs in
        await part(browser, problems).catch((error: unknown) =>
            check(`the part "${name}" runs to its end`, false, String(error))
        )
    }
    check('no page had an error', problems.length === 0, problems)
})

finish()
