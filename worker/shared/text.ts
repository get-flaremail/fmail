const NAMED_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ndash: '–',
    mdash: '—',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    hellip: '…',
    bull: '•',
    middot: '·',
    copy: '©',
    reg: '®',
    trade: '™',
    euro: '€',
    zwnj: '',
    zwj: '',
    shy: '',
}

export function decodeEntities(value: string) {
    return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
        const lower = entity.toLowerCase()
        if (lower.startsWith('#')) {
            const code = lower.startsWith('#x')
                ? Number.parseInt(lower.slice(2), 16)
                : Number(lower.slice(1))
            return Number.isInteger(code) && code > 0 && code <= 0x10_ff_ff
                ? String.fromCodePoint(code)
                : match
        }
        return NAMED_ENTITIES[lower] ?? match
    })
}

const BLOCK_END =
    /<\/(p|div|tr|li|h[1-6]|blockquote|table|section|article|header|footer|ul|ol|pre)\s*>/giu

const INLINE_TAG =
    /<\/?(a|abbr|b|bdi|bdo|big|cite|code|del|dfn|em|font|i|ins|kbd|mark|q|s|samp|small|span|strike|strong|sub|sup|time|tt|u|var|wbr)\b[^>]*>/giu

export function htmlToText(html: string) {
    const text = html
        .replace(/<!--[\s\S]*?-->/gu, ' ')
        .replace(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, ' ')
        .replace(/<br\s*\/?>/giu, '\n')
        .replace(BLOCK_END, '\n')
        .replace(INLINE_TAG, '')
        .replace(/<[^>]+>/gu, ' ')
    return decodeEntities(text)
        .replace(/[^\S\n]+/gu, ' ')
        .replace(/ ?\n ?/gu, '\n')
        .replace(/\n{3,}/gu, '\n\n')
        .trim()
}
