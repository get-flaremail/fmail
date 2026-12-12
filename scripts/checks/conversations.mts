// Usage: npm run dev, then node scripts/checks/conversations.mts
import { readFile } from 'node:fs/promises'
import { threadDetailSchema, threadPageSchema } from '@flaremail/worker/contract'
import { buildCorpus, ME } from '@flaremail/worker/corpus'
import type { BrowserContext, FrameLocator, Page } from 'playwright-core'
import { APP, check, eventually, finish, shows, withBrowser } from './kit.mts'
import { asOwner, deliverRaw, FILES_AT, FILES_ORIGIN, rowsOf, signIn } from './mailbox.mts'

const SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox'
const IMAGE_PATHS = [`${FILES_ORIGIN}/v1/files/`, `${FILES_ORIGIN}/v1/proxy?`]
const DANGEROUS =
    'script, iframe, frame, object, embed, form, input, svg, meta[http-equiv], link, [onload], [onclick], [onerror], a[href^="javascript:" i], a[href^=" javascript:" i]'

const PNG =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PHOTO = [
    'From: Photographer <photos@sender.test>',
    `To: <${ME}>`,
    'Subject: A photo attached',
    'Message-ID: <photo-attached@check.test>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="photo"',
    '',
    '--photo',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'The photo is attached.',
    '--photo',
    'Content-Type: image/png; name="dot.png"',
    'Content-Disposition: attachment; filename="dot.png"',
    'Content-Transfer-Encoding: base64',
    '',
    PNG,
    '--photo--',
    '',
].join('\r\n')
const LONG_ADDRESS = 'alexandria.montgomery@sender.test'
const LONG_SENDER = [
    `From: Alexandria <${LONG_ADDRESS}>`,
    `To: <${ME}>`,
    'Subject: A long sender',
    'Message-ID: <long-sender@check.test>',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'The sender has a long name and a long address.',
    '',
].join('\r\n')

for (const message of buildCorpus()) await deliverRaw(message.from, ME, message.raw)
await deliverRaw('photos@sender.test', ME, new TextEncoder().encode(PHOTO))
await deliverRaw(LONG_ADDRESS, ME, new TextEncoder().encode(LONG_SENDER))

const ids = new Map<string, string>()
for (const view of ['inbox', 'archive']) {
    let cursor: string | null = null
    for (let page = 0; page < 40; page++) {
        const query: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
        const found = threadPageSchema.parse(
            await asOwner('GET', `/v1/threads?view=${view}${query}`)
        )
        for (const thread of found.threads) ids.set(thread.subject, thread.id)
        cursor = found.nextCursor
        if (cursor === null) break
    }
}

function idOf(subject: string) {
    const id = ids.get(subject)
    if (!id) throw new Error(`The corpus has no conversation "${subject}"`)
    return id
}

async function open(page: Page, subject: string) {
    await page.goto(`${APP}/inbox/${idOf(subject)}`)
    await page.getByRole('list', { name: 'Messages' }).waitFor()
}

async function mailFrame(page: Page): Promise<FrameLocator> {
    const frame = page.locator('iframe').last().contentFrame()
    await frame.locator('#mail').waitFor()
    return frame
}

async function withPage(
    context: BrowserContext,
    run: (page: Page, mailRequests: string[]) => Promise<void>
) {
    const page = await context.newPage()
    const mailRequests: string[] = []
    page.on('request', (request) => {
        if (request.frame() !== page.mainFrame()) mailRequests.push(request.url())
    })
    await signIn(page)
    await run(page, mailRequests)
    await page.close()
}

await withBrowser(async (browser) => {
    const context = await browser.newContext({ acceptDownloads: true })
    const problems: string[] = []
    context.on('weberror', (error) => problems.push(error.error().message))

    await withPage(context, async (page, mailRequests) => {
        for (const [subject, text] of [
            ['Plain text hello', 'This is a plain message about pineapples.'],
            ['Café à la crème ☕', 'Café crème and a coffee ☕ for Jörg'],
            ['Menü du jour', "soupe à l'oignon et crème brûlée"],
            ['Smart quotes', '“hello” and paid 5€'],
            ['日本語', '日本語のテストです'],
        ] as const) {
            // biome-ignore lint/performance/noAwaitInLoops: one conversation at a time
            await open(page, subject)
            check(
                `"${subject}" reads in its character set`,
                (await shows(page.getByRole('heading', { name: subject }))) &&
                    (await shows(page.getByText(text))),
                subject
            )
        }

        await open(page, 'This week in widgets')
        const newsletter = await mailFrame(page)
        check(
            'the frame may not run scripts',
            (await page.locator('iframe').last().getAttribute('sandbox')) === SANDBOX
        )
        check(
            'the newsletter keeps nothing unsafe',
            (await newsletter.locator('#mail').locator(DANGEROUS).count()) === 0 &&
                (await newsletter
                    .getByRole('link', { name: 'full story' })
                    .getAttribute('href')) === 'https://sender.test/article?id=1&utm=mail',
            await newsletter.locator('#mail').locator(DANGEROUS).count()
        )
        await page.waitForTimeout(1000)
        check(
            'the frame requests only the mailbox files and its image proxy',
            mailRequests.length > 0 &&
                mailRequests.every((url) => IMAGE_PATHS.some((path) => url.startsWith(path))),
            mailRequests
        )

        await open(page, 'Inline logo')
        const logo = (await mailFrame(page)).getByRole('img', { name: 'Logo' })
        check(
            'an inline image shows from the mailbox files',
            (await eventually(
                async () =>
                    (await logo.evaluate((image: HTMLImageElement) => image.naturalWidth)) === 1
            )) && ((await logo.getAttribute('src')) ?? '').startsWith(`${FILES_AT}/v1/files/`)
        )

        for (const [subject, reply, quote] of [
            [
                'Re: The garden plan',
                'Sounds good, I will bring the seeds.',
                'Shall we plant the tomatoes on Saturday?',
            ],
            [
                'Re: Budget for next year',
                'The numbers look right to me.',
                'Can you check the budget before Friday?',
            ],
            [
                'Re: Photos from the trip',
                'They came out great, thank you!',
                'Here are the photos from the trip.',
            ],
        ] as const) {
            await open(page, subject)
            const frame = await mailFrame(page)
            const folded = frame.locator('details.fmail-quote')
            check(
                `the quote of "${subject}" is folded`,
                (await shows(frame.getByText(reply))) &&
                    !(await folded.evaluate((details: HTMLDetailsElement) => details.open)) &&
                    (await folded.getByText(quote).count()) === 1 &&
                    !(await frame.getByText(quote).isVisible())
            )
            await folded.locator('summary').click()
            check(`the quote of "${subject}" opens`, await frame.getByText(quote).isVisible())
        }
        await open(page, 'Lunch on Friday?')
        const textQuote = page.locator('details').filter({ hasText: '> Are you free for lunch' })
        check(
            'the quote of a reply in plain text is folded',
            (await shows(page.getByText('Never mind, I booked a table for noon.'))) &&
                (await textQuote.count()) === 1 &&
                !(await textQuote.evaluate((details: HTMLDetailsElement) => details.open))
        )

        await open(page, 'Urgent wire transfer')
        check(
            'mail that fails its domain check carries a warning',
            await shows(
                page
                    .getByRole('note')
                    .filter({ hasText: 'did not confirm that it sent this message' })
            )
        )

        await open(page, 'Your invoice')
        const pdf = page.getByRole('button', { name: 'invoice-december.pdf' })
        const [download] = await Promise.all([page.waitForEvent('download'), pdf.click()])
        const saved = await download.path()
        check(
            'a PDF downloads with its name and its bytes',
            download.suggestedFilename() === 'invoice-december.pdf' &&
                (await readFile(saved, 'latin1')).startsWith('%PDF-1.4'),
            download.suggestedFilename()
        )
        await page.getByRole('button', { name: 'More' }).last().click()
        await page.getByRole('menuitem', { name: 'Show original' }).click()
        const dialog = page.getByRole('dialog', { name: 'Original message' })
        await dialog.getByText('invoice-december.pdf').first().waitFor()
        const [original] = await Promise.all([
            page.waitForEvent('download'),
            dialog.getByRole('button', { name: 'Download' }).click(),
        ])
        check(
            'Show original shows the message as it arrived, and downloads it',
            (await readFile(await original.path(), 'latin1')).includes(
                'Content-Type: application/pdf; name="invoice-december.pdf"'
            )
        )
        await page.keyboard.press('Escape')

        await open(page, 'A photo attached')
        await page.getByRole('button', { name: 'dot.png' }).click()
        const viewer = page.getByRole('dialog', { name: 'dot.png' })
        check(
            'an attached image opens in the viewer',
            await eventually(
                async () =>
                    (await viewer
                        .getByRole('img', { name: 'dot.png' })
                        .evaluate((image: HTMLImageElement) => image.naturalWidth)) === 1
            )
        )
        await page.keyboard.press('Escape')

        const unreadId = idOf('Smart quotes')
        await asOwner('POST', '/v1/threads/actions', { ids: [unreadId], action: 'unread' })
        await page.goto(`${APP}/inbox/${unreadId}`)
        check(
            'opening a conversation marks it read on the Worker',
            await eventually(async () => {
                const detail = threadDetailSchema.parse(
                    await asOwner('GET', `/v1/threads/${unreadId}`)
                )
                return detail.thread.unreadCount === 0
            })
        )
        await page
            .getByRole('toolbar', { name: 'Actions on this conversation' })
            .getByRole('button', { name: 'Archive' })
            .click()
        await page.waitForURL(`${APP}/inbox`)
        check(
            'archiving from the conversation goes back to the list',
            await eventually(async () => {
                const detail = threadDetailSchema.parse(
                    await asOwner('GET', `/v1/threads/${unreadId}`)
                )
                return detail.thread.mailbox === 'archive'
            })
        )
        await asOwner('POST', '/v1/threads/actions', { ids: [unreadId], action: 'inbox' })

        await page
            .getByRole('toolbar', { name: 'Actions on the list' })
            .getByRole('button', { name: 'Older' })
            .click()
        await page.getByText('51–100').waitFor()
        const list = page.getByRole('list', { name: 'Conversations' })
        await list.evaluate((element) => {
            element.scrollTop = 600
        })
        const scrolled = await list.evaluate((element) => element.scrollTop)
        await rowsOf(page).nth(20).getByRole('link').click()
        await page.getByRole('list', { name: 'Messages' }).waitFor()
        await page.getByRole('button', { name: 'Back to the list' }).click()
        check(
            'back from a conversation, the list is on the same page and at the same place',
            (await shows(page.getByText('51–100'))) &&
                (await eventually(
                    async () => (await list.evaluate((element) => element.scrollTop)) === scrolled
                )),
            { scrolled, now: await list.evaluate((element) => element.scrollTop) }
        )
    })

    check('no page had an error', problems.length === 0, problems)
    await context.close()

    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await withPage(phone, async (page) => {
        await open(page, 'A long sender')
        const message = page.getByRole('list', { name: 'Messages' }).getByRole('listitem').first()
        const address = await message.getByText(LONG_ADDRESS, { exact: true }).boundingBox()
        const time = await message.locator('time').first().boundingBox()
        check(
            "an opened message's sender ends before its time at 390 px",
            address !== null && time !== null && address.x + address.width <= time.x,
            { address, time }
        )
    })
    await phone.close()

    const asking = await browser.newContext()
    await asking.addInitScript(() => {
        localStorage.setItem(
            'fmail:v1:settings',
            JSON.stringify({
                state: { theme: 'system', sidebar: 'open', images: 'ask' },
                version: 1,
            })
        )
    })
    await withPage(asking, async (page, mailRequests) => {
        await open(page, 'This week in widgets')
        await mailFrame(page)
        await page.waitForTimeout(1500)
        const proxied = () =>
            mailRequests.filter((url) => url.startsWith(`${FILES_ORIGIN}/v1/proxy?`))
        check(
            'with "Ask first", the newsletter requests no image from the web',
            proxied().length === 0 &&
                (await shows(page.getByRole('button', { name: 'Show images' }))),
            proxied()
        )
        await page.getByRole('button', { name: 'Show images' }).click()
        check(
            '"Show images" brings the images from the web',
            await eventually(async () => proxied().length > 0)
        )
    })
    await asking.close()
})

finish()
