// Where mail apps begin the quote of the message that a reply answers
const QUOTE_STARTS = [
    '.gmail_quote',
    '#appendonsend',
    '#divRplyFwdMsg',
    'blockquote[type="cite"]',
    '.yahoo_quoted',
    '.protonmail_quote',
].join(', ')

const FORWARD = /^\s*(?:fwd?|fw)\s*:/iu
const QUOTED_LINE = /^\s*>/u
const NEWLINES = /\r\n?/gu

export function isForward(subject: string) {
    return FORWARD.test(subject)
}

function textBefore(root: DocumentFragment, end: Node) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let text = ''
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!(node.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING)) break
        if (node.parentElement?.tagName !== 'STYLE') text += node.textContent ?? ''
    }
    return text
}

export function foldQuote(root: DocumentFragment) {
    const start = root.querySelector(QUOTE_STARTS)
    if (!start?.parentNode) return
    // Outlook draws a rule above its quote
    const previous = start.previousElementSibling
    const first = previous?.tagName === 'HR' ? previous : start
    if (!textBefore(root, first).trim()) return

    const details = document.createElement('details')
    details.className = 'fmail-quote'
    const summary = document.createElement('summary')
    summary.title = 'Show the quoted text'
    summary.setAttribute('aria-label', 'Quoted text')
    summary.textContent = '•••'
    details.append(summary)
    first.before(details)
    for (let node: ChildNode | null = first; node; ) {
        const next: ChildNode | null = node.nextSibling
        details.append(node)
        node = next
    }
}

export function splitTextQuote(text: string): { reply: string; quote: string | null } {
    const lines = text.replace(NEWLINES, '\n').trimEnd().split('\n')
    let start = lines.length
    while (start > 0 && (QUOTED_LINE.test(lines[start - 1] ?? '') || !lines[start - 1]?.trim())) {
        start -= 1
    }
    const quoted = lines.slice(start)
    if (!quoted.some((line) => QUOTED_LINE.test(line))) return { reply: text, quote: null }
    let attribution = start - 1
    while (attribution >= 0 && !lines[attribution]?.trim()) attribution -= 1
    if (lines[attribution]?.trimEnd().endsWith(':')) start = attribution
    const reply = lines.slice(0, start).join('\n').trimEnd()
    if (!reply) return { reply: text, quote: null }
    return { reply, quote: lines.slice(start).join('\n').trim() }
}
