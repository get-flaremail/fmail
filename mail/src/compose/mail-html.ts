import { type UploadId, uploadIdSchema } from '@flaremail/worker/contract'
import { mailbox } from '@/lib/connection.ts'

const BLOCKS = new Set(['P', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'DIV'])

function parse(html: string) {
    const template = document.createElement('template')
    template.innerHTML = html
    return template
}

const previews = new Map<UploadId, string>()

export function rememberPreview(id: UploadId, url: string) {
    previews.set(id, url)
}

function uploadsIn(html: string) {
    return [...parse(html).content.querySelectorAll('img[src^="cid:"]')].flatMap((image) => {
        const id = uploadIdSchema.safeParse(image.getAttribute('src')?.slice(4))
        return id.success && !previews.has(id.data) ? [id.data] : []
    })
}

const loading = new Map<string, Promise<void>>()

export function draftImages(html: string) {
    let ready = loading.get(html)
    if (!ready) {
        ready = Promise.allSettled(
            uploadsIn(html).map(async (id) => {
                rememberPreview(id, URL.createObjectURL(await mailbox.uploadImage(id)))
            })
        ).then(() => undefined)
        loading.set(html, ready)
    }
    return ready
}

export function toEditorHtml(html: string) {
    const template = parse(html)
    for (const image of template.content.querySelectorAll('img[src^="cid:"]')) {
        const id = uploadIdSchema.safeParse(image.getAttribute('src')?.slice(4))
        if (!id.success) continue
        image.setAttribute('data-upload', id.data)
        image.setAttribute('src', previews.get(id.data) ?? mailbox.uploadPath(id.data))
    }
    for (const paragraph of template.content.querySelectorAll('p')) {
        if (paragraph.childNodes.length === 1 && paragraph.firstChild?.nodeName === 'BR') {
            paragraph.replaceChildren()
        }
    }
    return template.innerHTML
}

export function toMailHtml(html: string) {
    const template = parse(html)
    for (const paragraph of template.content.querySelectorAll('p')) {
        paragraph.style.margin = '0'
        if (!paragraph.hasChildNodes()) paragraph.append(document.createElement('br'))
    }
    for (const quote of template.content.querySelectorAll('blockquote')) {
        quote.setAttribute('style', 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex')
    }
    for (const image of template.content.querySelectorAll('img[data-upload]')) {
        image.setAttribute('src', `cid:${image.getAttribute('data-upload')}`)
        image.removeAttribute('data-upload')
        image.setAttribute('style', 'max-width:100%')
    }
    return template.innerHTML
}

function inlineText(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replaceAll(' ', ' ')
    if (!(node instanceof Element)) return ''
    if (node.nodeName === 'BR') return '\n'
    if (node.nodeName === 'IMG') return `[image: ${node.getAttribute('alt') || 'image'}]`
    const words = [...node.childNodes].map(inlineText).join('')
    const href = node.nodeName === 'A' ? (node.getAttribute('href') ?? '') : ''
    return href && href !== words && !href.startsWith('mailto:') ? `${words} <${href}>` : words
}

function blockLines(element: Element): string[] {
    switch (element.nodeName) {
        case 'P': {
            const words = inlineText(element)
            return (words.endsWith('\n') ? words.slice(0, -1) : words).split('\n')
        }
        case 'UL':
        case 'OL':
            return [...element.children].flatMap((item, index) => {
                const marker = element.nodeName === 'OL' ? `${index + 1}. ` : '* '
                return linesOf(item).map(
                    (line, at) => `${at === 0 ? marker : ' '.repeat(marker.length)}${line}`
                )
            })
        case 'BLOCKQUOTE':
            return linesOf(element).map((line) => (line ? `> ${line}` : '>'))
        default:
            return linesOf(element)
    }
}

function linesOf(parent: ParentNode): string[] {
    const lines: string[] = []
    let words = ''
    for (const node of parent.childNodes) {
        if (node instanceof Element && BLOCKS.has(node.nodeName)) {
            if (words.trim()) lines.push(...words.split('\n'))
            words = ''
            lines.push(...blockLines(node))
        } else {
            words += inlineText(node)
        }
    }
    if (words.trim()) lines.push(...words.split('\n'))
    return lines
}

export function mailText(html: string) {
    return linesOf(parse(html).content).join('\n').trim()
}
