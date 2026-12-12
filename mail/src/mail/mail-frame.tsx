import ImageOff from 'lucide-react/icons/image-off'
import { type SyntheticEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useDarkTheme } from '#ui/theme.ts'
import { startFromMailto } from '@/compose/start.ts'
import { atMailbox, mailImages } from '@/lib/connection.ts'
import { foldQuote } from '@/mail/quotes.ts'
import { useSettings } from '@/store/settings.ts'

const SETS_COLORS =
    /(?:^|[\s;"'{])(?:color|background(?:-color)?)\s*:|\s(?:bgcolor|color|text)\s*=/iu

const SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox'
const IMAGE_ATTRIBUTES = ['src', 'background']

// The frame's nodes belong to its own window, so instanceof cannot tell them
function isElement(target: EventTarget): target is Element {
    return 'getAttribute' in target && 'nodeName' in target
}

function openMailto(event: MouseEvent) {
    const link = event.composedPath().find((target) => isElement(target) && target.nodeName === 'A')
    const href = link && isElement(link) ? (link.getAttribute('href') ?? '') : ''
    if (!href.toLowerCase().startsWith('mailto:')) return
    event.preventDefault()
    startFromMailto(href)
}

function prepare(html: string, options: { fold: boolean; webImages: boolean }) {
    // a template's content is inert: it loads no image and runs nothing
    const template = document.createElement('template')
    template.innerHTML = html
    let hidden = 0
    for (const element of template.content.querySelectorAll('[src], [background]')) {
        for (const name of IMAGE_ATTRIBUTES) {
            const value = element.getAttribute(name)
            if (value === null) continue
            if (!options.webImages && mailImages.isFromWeb(value)) {
                element.removeAttribute(name)
                hidden += 1
            } else {
                element.setAttribute(name, atMailbox(value))
            }
        }
    }
    if (options.fold) foldQuote(template.content)
    return { html: template.innerHTML, hidden }
}

interface Look {
    paper: boolean
    dark: boolean
    webImages: boolean
}

function mailDocument(html: string, { paper, dark, webImages }: Look) {
    const images = webImages ? `${mailImages.files()} ${mailImages.proxy()}` : mailImages.files()
    const policy = `default-src 'none'; img-src ${images} data:; style-src 'unsafe-inline'`
    const onDark = dark && !paper
    const text = onDark ? '#ededed' : '#1d2025'
    const link = onDark ? '#f6821f' : '#b4520a'
    const rule = onDark ? 'rgb(255 255 255 / 0.2)' : '#cbd0d7'
    const chip = onDark ? 'rgb(255 255 255 / 0.1)' : '#eef0f3'
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="${onDark ? 'dark' : 'light'}">
<base target="_blank">
<style>
html, body { margin: 0; padding: 0; background: transparent; }
body { font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: ${text}; overflow-wrap: break-word; }
#mail { display: flow-root; overflow-x: auto; padding: ${paper && dark ? '16px' : '0'}; }
img { max-width: 100%; height: auto; }
a[href] { color: ${link}; }
blockquote { margin: 0 0 0 4px; padding-left: 12px; border-left: 2px solid ${rule}; }
pre { white-space: pre-wrap; }
details.fmail-quote > summary { display: inline-block; list-style: none; cursor: pointer; margin: 8px 0; padding: 0 8px; border-radius: 6px; background: ${chip}; color: ${text}; font-size: 12px; line-height: 16px; letter-spacing: 1px; }
details.fmail-quote > summary::-webkit-details-marker { display: none; }
</style></head><body><div id="mail">${html}</div></body></html>`
}

export function MailFrame({ html, title, fold }: { html: string; title: string; fold: boolean }) {
    const theme = useSettings((settings) => settings.theme)
    const askFirst = useSettings((settings) => settings.images === 'ask')
    const dark = useDarkTheme(theme)
    const [webImages, setWebImages] = useState(!askFirst)
    const [height, setHeight] = useState(0)
    const observer = useRef<ResizeObserver | null>(null)
    const paper = SETS_COLORS.test(html)
    const prepared = useMemo(() => prepare(html, { fold, webImages }), [html, fold, webImages])
    const source = useMemo(
        () => mailDocument(prepared.html, { paper, dark, webImages }),
        [prepared, paper, dark, webImages]
    )
    useEffect(() => () => observer.current?.disconnect(), [])

    const measure = (event: SyntheticEvent<HTMLIFrameElement>) => {
        observer.current?.disconnect()
        const frameDocument = event.currentTarget.contentDocument
        const mail = frameDocument?.getElementById('mail')
        // The frame's own observer sees the frame's layout in order. One from the app's window
        // reports a loop when images in the mail load.
        const FrameObserver = frameDocument?.defaultView?.ResizeObserver
        if (!(frameDocument && mail && FrameObserver)) return
        observer.current = new FrameObserver(() => setHeight(Math.ceil(mail.offsetHeight)))
        observer.current.observe(mail)
        frameDocument.addEventListener('click', openMailto)
    }

    return (
        <>
            {prepared.hidden > 0 ? (
                <div className="mb-3 flex items-center gap-3 rounded-lg bg-sunken px-3 py-2 text-muted text-xs">
                    <ImageOff size={16} className="shrink-0" />
                    <span className="flex-1">
                        Images from the web are not shown in this message.
                    </span>
                    <button
                        type="button"
                        className="font-semibold text-accent hover:underline"
                        onClick={() => setWebImages(true)}
                    >
                        Show images
                    </button>
                </div>
            ) : null}
            <iframe
                title={title}
                sandbox={SANDBOX}
                srcDoc={source}
                onLoad={measure}
                style={{ height }}
                className={`block w-full border-0 ${paper && dark ? 'rounded-lg bg-white' : ''}`}
            />
        </>
    )
}
