import type { ReactNode } from 'react'
import { startFromMailto } from '@/compose/start.ts'
import { splitTextQuote } from '@/mail/quotes.ts'

const LINK = /https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]}'’”]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/giu

function withLinks(text: string) {
    const parts: ReactNode[] = []
    let last = 0
    for (const match of text.matchAll(LINK)) {
        const found = match[0]
        if (match.index > last) parts.push(text.slice(last, match.index))
        const web = found.includes('://')
        parts.push(
            <a
                key={match.index}
                href={web ? found : `mailto:${found}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                    if (web) return
                    event.preventDefault()
                    startFromMailto(`mailto:${found}`)
                }}
                className="text-accent underline-offset-2 hover:underline"
            >
                {found}
            </a>
        )
        last = match.index + found.length
    }
    if (last < text.length) parts.push(text.slice(last))
    return parts
}

export function PlainText({ text, fold }: { text: string; fold: boolean }) {
    const { reply, quote } = fold ? splitTextQuote(text) : { reply: text, quote: null }
    return (
        <div className="whitespace-pre-wrap break-words leading-relaxed">
            {withLinks(reply)}
            {quote ? (
                <details className="mt-2">
                    <summary
                        title="Show the quoted text"
                        aria-label="Quoted text"
                        className="inline-block cursor-pointer list-none rounded-md bg-sunken px-2 text-muted text-xs leading-4 tracking-widest [&::-webkit-details-marker]:hidden"
                    >
                        •••
                    </summary>
                    <div className="mt-2 border-line-strong border-l-2 pl-3 text-muted">
                        {withLinks(quote)}
                    </div>
                </details>
            ) : null}
        </div>
    )
}
