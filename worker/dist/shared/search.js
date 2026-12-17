export const PLACES = ['inbox', 'archive', 'sent', 'trash', 'anywhere'];
export const STATES = ['starred', 'unread', 'read'];
export const MAX_CONDITIONS = 16;
const KB = 1024;
const MB = 1024 * KB;
const SPACE = /\s/u;
const SPACES = /\s+/gu;
const QUOTES_AND_PARENTHESES = /["()]/gu;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;
const LETTERS = /^[A-Za-z]+$/u;
const ESCAPED = /\\(.)/gsu;
const BARE_NAME = /^[^\s"()]+$/u;
const SIZE = /^(\d+(?:\.\d+)?)([km]?)b?$/iu;
const DATE = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/u;
const UNITS = { '': 1, K: KB, M: MB };
const isPlace = (value) => PLACES.some((place) => place === value);
const isState = (value) => STATES.some((state) => state === value);
// As NFKC writes it, so that the full-width forms of quotes, parentheses, colons and letters work
const plain = (char) => (char ?? '').normalize('NFKC');
function closing(text, from, char) {
    let at = from;
    while (at < text.length && plain(text[at]) !== char)
        at += char === '"' && text[at] === '\\' ? 2 : 1;
    return Math.min(at, text.length);
}
function tokenAt(text, start) {
    let colon = start;
    while (LETTERS.test(plain(text[colon])))
        colon += 1;
    const name = colon > start && plain(text[colon]) === ':'
        ? text.slice(start, colon).normalize('NFKC').toLowerCase()
        : null;
    const from = name === null ? start : colon + 1;
    const first = plain(text[from]);
    if (first === '"' || (first === '(' && name !== null)) {
        const end = closing(text, from + 1, first === '"' ? '"' : ')');
        const inner = text.slice(from + 1, end);
        return {
            name,
            value: first === '"' ? inner.replace(ESCAPED, '$1') : inner,
            quoted: first === '"',
            raw: text.slice(start, end + 1),
        };
    }
    let stop = from;
    while (stop < text.length && !SPACE.test(text[stop] ?? ''))
        stop += 1;
    return { name, value: text.slice(from, stop), quoted: false, raw: text.slice(start, stop) };
}
const cleaned = (value) => value.normalize('NFKC').replace(QUOTES_AND_PARENTHESES, ' ').replace(SPACES, ' ').trim();
function words(value) {
    return cleaned(value)
        .split(' ')
        .flatMap((text) => {
        if (text.startsWith('-') && WORD_CHARACTER.test(text)) {
            return [{ kind: 'without', text: text.slice(1) }];
        }
        return WORD_CHARACTER.test(text) ? [{ kind: 'word', text }] : [];
    });
}
function sizeOf(value) {
    const match = SIZE.exec(value);
    if (!match)
        return null;
    const unit = match[2]?.toUpperCase();
    return { amount: Number(match[1]), unit: unit === 'K' || unit === 'M' ? unit : '' };
}
export const bytesOf = (size) => Math.round(size.amount * UNITS[size.unit]);
function dayOf(value) {
    const match = DATE.exec(value);
    if (!match)
        return null;
    const day = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
    const date = new Date(Date.UTC(day.year, day.month - 1, day.day));
    const real = date.getUTCFullYear() === day.year &&
        date.getUTCMonth() === day.month - 1 &&
        date.getUTCDate() === day.day;
    return real ? day : null;
}
function operator(name, value) {
    const text = cleaned(value);
    const lower = text.toLowerCase();
    switch (name) {
        case 'from':
        case 'to':
        case 'subject':
            return WORD_CHARACTER.test(text) ? { kind: name, text } : null;
        case 'label':
            return text === '' ? null : { kind: 'label', name: text };
        case 'larger':
        case 'smaller': {
            const size = sizeOf(text);
            return size ? { kind: name, size } : null;
        }
        case 'after':
        case 'before': {
            const day = dayOf(text);
            return day ? { kind: name, day } : null;
        }
        case 'in':
            return isPlace(lower) ? { kind: 'in', place: lower } : null;
        case 'is':
            return isState(lower) ? { kind: 'is', state: lower } : null;
        case 'has':
            return lower === 'attachment' ? { kind: 'attachment' } : null;
        default:
            return null;
    }
}
function conditionOf(token) {
    if (token.name !== 'label' || !token.quoted)
        return operator(token.name, token.value);
    const name = token.value.trim();
    return name === '' ? null : { kind: 'label', name };
}
function conditionsIn(input) {
    const conditions = [];
    let at = 0;
    while (at < input.length) {
        if (SPACE.test(input[at] ?? '')) {
            at += 1;
            continue;
        }
        const token = tokenAt(input, at);
        at += token.raw.length;
        const known = token.name === null ? null : conditionOf({ ...token, name: token.name });
        conditions.push(...(known ? [known] : words(token.name === null ? token.value : token.raw)));
    }
    return conditions;
}
export function readSearch(input) {
    const conditions = conditionsIn(input);
    return {
        conditions: conditions.slice(0, MAX_CONDITIONS),
        leftOut: Math.max(0, conditions.length - MAX_CONDITIONS),
    };
}
export function parseSearch(input) {
    return readSearch(input).conditions;
}
function offsetAt(time, zone) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
    }).formatToParts(time);
    const part = (type) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
    const local = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
    return local - Math.floor(time / 1000) * 1000;
}
// the second step covers a change of the clock
export function startOfDay(day, zone) {
    const midnight = Date.UTC(day.year, day.month - 1, day.day);
    const guess = midnight - offsetAt(midnight, zone);
    return midnight - offsetAt(guess, zone);
}
export function isTimeZone(zone) {
    try {
        return (new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone !== '');
    }
    catch {
        return false;
    }
}
const twoDigits = (value) => String(value).padStart(2, '0');
const dayText = (day, separator) => [String(day.year), twoDigits(day.month), twoDigits(day.day)].join(separator);
const valueText = (text) => (SPACE.test(text) ? `(${text})` : text);
function labelText(name) {
    if (BARE_NAME.test(name) && name.normalize('NFKC') === name)
        return name;
    const escaped = Array.from(name, (char) => char === '\\' || plain(char) === '"' ? `\\${char}` : char);
    return `"${escaped.join('')}"`;
}
function conditionText(condition) {
    switch (condition.kind) {
        case 'word':
            return condition.text;
        case 'without':
            return `-${condition.text}`;
        case 'from':
        case 'to':
        case 'subject':
            return `${condition.kind}:${valueText(condition.text)}`;
        case 'label':
            return `label:${labelText(condition.name)}`;
        case 'larger':
        case 'smaller':
            return `${condition.kind}:${condition.size.amount}${condition.size.unit}`;
        case 'after':
        case 'before':
            return `${condition.kind}:${dayText(condition.day, '/')}`;
        case 'in':
            return `in:${condition.place}`;
        case 'is':
            return `is:${condition.state}`;
        case 'attachment':
            return 'has:attachment';
        default: {
            const exhaustive = condition;
            return exhaustive;
        }
    }
}
export function searchText(conditions) {
    return conditions.map(conditionText).join(' ');
}
export const SPANS = [
    { label: '1 day', unit: 'day', count: 1 },
    { label: '3 days', unit: 'day', count: 3 },
    { label: '1 week', unit: 'day', count: 7 },
    { label: '2 weeks', unit: 'day', count: 14 },
    { label: '1 month', unit: 'month', count: 1 },
    { label: '2 months', unit: 'month', count: 2 },
    { label: '6 months', unit: 'month', count: 6 },
    { label: '1 year', unit: 'month', count: 12 },
];
export const PLACE_CHOICES = [
    { label: 'All mail', value: '' },
    { label: 'Inbox', value: 'in:inbox' },
    { label: 'Starred', value: 'is:starred' },
    { label: 'Sent', value: 'in:sent' },
    { label: 'Archive', value: 'in:archive' },
    { label: 'Trash', value: 'in:trash' },
    { label: 'Unread', value: 'is:unread' },
];
export const labelChoice = (name) => ({
    label: name,
    value: conditionText({ kind: 'label', name }),
});
const ONE_DAY = { unit: 'day', count: 1 };
const WITH_FILE = { kind: 'attachment' };
const sameDay = (a, b) => a.year === b.year && a.month === b.month && a.day === b.day;
const daysIn = (day) => new Date(Date.UTC(day.year, day.month, 0)).getUTCDate();
function dayAt(time) {
    const date = new Date(time);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}
function earlier(day, shift) {
    if (shift.unit === 'day')
        return dayAt(Date.UTC(day.year, day.month - 1, day.day - shift.count));
    const month = dayAt(Date.UTC(day.year, day.month - 1 - shift.count, 1));
    return { ...month, day: Math.min(day.day, daysIn(month)) };
}
function later(day, shift) {
    const months = shift.unit === 'month' ? shift.count : 0;
    const days = shift.unit === 'day' ? shift.count : 0;
    return dayAt(Date.UTC(day.year, day.month - 1 + months, day.day + days));
}
const windowOf = (day, span) => ({
    after: earlier(day, span),
    before: later(later(day, span), ONE_DAY),
});
function daysFrom(after, span) {
    const day = later(after, span);
    if (span.unit === 'day' || after.day < daysIn(after))
        return [day];
    return Array.from({ length: daysIn(day) - day.day + 1 }, (_, index) => ({
        ...day,
        day: day.day + index,
    }));
}
function spanOf(after, before) {
    for (const span of SPANS) {
        const day = daysFrom(after, span).find((each) => {
            const window = windowOf(each, span);
            return sameDay(window.after, after) && sameDay(window.before, before);
        });
        if (day)
            return { span, day };
    }
    return null;
}
export function fieldsOf(text, labels) {
    const sameName = new Intl.Collator(undefined, { sensitivity: 'accent' });
    const fields = {
        from: '',
        to: '',
        subject: '',
        words: '',
        without: '',
        size: { compare: 'larger', amount: '', unit: 'MB' },
        within: '1 day',
        date: '',
        place: '',
        attachment: false,
    };
    const conditions = conditionsIn(text);
    const after = conditions.find((condition) => condition.kind === 'after');
    const before = conditions.find((condition) => condition.kind === 'before');
    const span = after && before ? spanOf(after.day, before.day) : null;
    if (span) {
        fields.within = span.span.label;
        fields.date = dayText(span.day, '-');
    }
    const rest = [];
    const without = [];
    for (const condition of conditions) {
        switch (condition.kind) {
            case 'from':
            case 'to':
            case 'subject':
                if (fields[condition.kind] === '')
                    fields[condition.kind] = condition.text;
                else
                    rest.push(condition);
                break;
            case 'without':
                without.push(condition.text);
                break;
            case 'larger':
            case 'smaller':
                if (fields.size.amount === '' && condition.size.unit !== '') {
                    fields.size = {
                        compare: condition.kind,
                        amount: String(condition.size.amount),
                        unit: condition.size.unit === 'M' ? 'MB' : 'KB',
                    };
                }
                else
                    rest.push(condition);
                break;
            case 'after':
            case 'before':
                if (!(span && (condition === after || condition === before)))
                    rest.push(condition);
                break;
            case 'in':
            case 'is': {
                const value = conditionText(condition);
                const known = PLACE_CHOICES.some((choice) => choice.value === value);
                if (fields.place === '' && known)
                    fields.place = value;
                else
                    rest.push(condition);
                break;
            }
            case 'label': {
                const label = labels.find((name) => sameName.compare(name, condition.name) === 0);
                if (fields.place === '' && label !== undefined)
                    fields.place = labelChoice(label).value;
                else
                    rest.push(condition);
                break;
            }
            case 'attachment':
                fields.attachment = true;
                break;
            case 'word':
                rest.push(condition);
                break;
            default: {
                const exhaustive = condition;
                return exhaustive;
            }
        }
    }
    fields.words = searchText(rest);
    fields.without = without.join(' ');
    return fields;
}
export function fieldsText(fields) {
    const person = (name) => {
        const condition = operator(name, fields[name]);
        return condition ? [condition] : [];
    };
    const amount = Number(fields.size.amount);
    const size = fields.size.amount.trim() !== '' && amount > 0
        ? [
            {
                kind: fields.size.compare,
                size: { amount, unit: fields.size.unit === 'MB' ? 'M' : 'K' },
            },
        ]
        : [];
    const day = dayOf(fields.date);
    const span = SPANS.find((each) => each.label === fields.within) ?? SPANS[0];
    const window = day ? windowOf(day, span) : null;
    const days = window
        ? [
            { kind: 'after', day: window.after },
            { kind: 'before', day: window.before },
        ]
        : [];
    return searchText([
        ...person('from'),
        ...person('to'),
        ...person('subject'),
        ...conditionsIn(fields.words),
        ...words(fields.without).map((condition) => condition.kind === 'word' ? { kind: 'without', text: condition.text } : condition),
        ...size,
        ...days,
        ...conditionsIn(fields.place),
        ...(fields.attachment ? [WITH_FILE] : []),
    ]);
}
