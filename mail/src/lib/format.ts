import type { DraftAuthor } from '@flaremail/worker/contract'

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dayAndMonth = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat(undefined, {
    year: '2-digit',
    month: 'numeric',
    day: 'numeric',
})
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' })
const mediumDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function listDate(at: number, now = Date.now()) {
    const date = new Date(at)
    const today = new Date(now)
    if (date.toDateString() === today.toDateString()) return time.format(date)
    if (date.getFullYear() === today.getFullYear()) return dayAndMonth.format(date)
    return fullDate.format(date)
}

export function exactDate(at: number) {
    return longDate.format(new Date(at))
}

export function messageDate(at: number, now = Date.now()) {
    const date = new Date(at)
    if (date.toDateString() === new Date(now).toDateString()) return time.format(date)
    return mediumDate.format(date)
}

const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB']
const SPACES = /\s+/u

export function size(bytes: number) {
    let value = bytes
    let unit = 0
    while (value >= 1024 && unit < UNITS.length - 1) {
        value /= 1024
        unit += 1
    }
    const rounded = value >= 10 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10
    return `${rounded} ${UNITS[unit]}`
}

interface Named {
    name: string
    address: string
    me?: boolean
}

function firstName({ name, address }: Named) {
    const trimmed = name.trim()
    if (trimmed) return trimmed.split(SPACES)[0] ?? trimmed
    return address.split('@')[0] ?? address
}

export function names(people: readonly Named[]) {
    const [only] = people
    if (people.length === 1 && only) return only.me ? 'me' : only.name.trim() || only.address
    return people.map((person) => (person.me ? 'me' : firstName(person))).join(', ')
}

export function sharedBy(author: DraftAuthor) {
    return author.kind === 'other' && author.name.trim()
        ? `Shared by ${author.name.trim()}`
        : 'Shared'
}
