import { decodeEntities } from '../shared/text.ts'
import { normalizeContentId } from './mime.ts'

export interface ImageLinks {
    inline: (contentId: string) => string | undefined
    remote: (url: string) => Promise<string>
}

const REMOVED_ELEMENTS = [
    'script',
    'iframe',
    'frame',
    'frameset',
    'object',
    'embed',
    'applet',
    'noscript',
    'template',
    'base',
    'meta',
    'link',
    'title',
    'svg',
    'math',
    'input',
    'select',
    'textarea',
    'audio',
    'video',
    'source',
    'track',
    'canvas',
    'dialog',
    'portal',
].join(', ')

const UNWRAPPED_ELEMENTS = 'html, head, form, button'

const DROPPED_ATTRIBUTES = new Set([
    'srcset',
    'ping',
    'action',
    'formaction',
    'poster',
    'cite',
    'longdesc',
    'lowsrc',
    'dynsrc',
    'xlink:href',
    'data',
    'http-equiv',
    'autofocus',
    'contenteditable',
])

const SAFE_LINK = /^(https?:|mailto:|tel:|#)/iu
const CID_URL = /^cid:/iu
const HTTP_URL = /^https?:\/\//iu
const SAFE_DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,/iu

async function imageSource(value: string, links: ImageLinks) {
    const source = decodeEntities(value.trim())
    if (CID_URL.test(source)) {
        const contentId = normalizeContentId(source.slice(4))
        return contentId ? links.inline(contentId) : undefined
    }
    if (SAFE_DATA_IMAGE.test(source)) return source
    if (source.startsWith('//')) return links.remote(`https:${source}`)
    if (HTTP_URL.test(source)) return links.remote(source)
}

async function cleanAttributes(element: Element, links: ImageLinks) {
    if (element.removed) return
    for (const [name, value] of [...element.attributes]) {
        const key = name.toLowerCase()
        if (key.startsWith('on') || DROPPED_ATTRIBUTES.has(key)) {
            element.removeAttribute(name)
        } else if (key === 'href') {
            if (!SAFE_LINK.test(value.trim())) element.removeAttribute(name)
        } else if (key === 'src' || key === 'background') {
            const source = await imageSource(value, links)
            if (source) element.setAttribute(name, source)
            else element.removeAttribute(name)
        }
    }
    if (element.tagName === 'a') element.setAttribute('rel', 'noopener noreferrer')
    if (element.tagName === 'img') element.setAttribute('loading', 'lazy')
}

export function cleanHtml(html: string, links: ImageLinks) {
    const rewriter = new HTMLRewriter()
        .onDocument({
            comments: (comment) => {
                comment.remove()
            },
        })
        .on(REMOVED_ELEMENTS, {
            element: (element) => {
                element.remove()
            },
        })
        .on(UNWRAPPED_ELEMENTS, {
            element: (element) => {
                element.removeAndKeepContent()
            },
        })
        .on('body', {
            element: (element) => {
                element.tagName = 'div'
                element.setAttribute('class', 'mail-body')
            },
        })
        .on('*', { element: (element) => cleanAttributes(element, links) })
    const response = new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    return rewriter.transform(response).text()
}

export function textToHtml(text: string) {
    const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    return `<!doctype html><html><body><div style="white-space:pre-wrap;font-family:-apple-system,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.4">${escaped}</div></body></html>`
}
