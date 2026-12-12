import type { Me } from '@flaremail/worker/contract'
import { useEffect } from 'react'
import * as z from 'zod/mini'

export const ON_OUR_HOST = import.meta.env.MODE === 'hosted'

const accountSchema = z.object({
    id: z.string(),
    url: z.string(),
    userId: z.string(),
    deviceId: z.string(),
    token: z.string(),
    name: z.string(),
    address: z.string(),
    role: z.enum(['owner', 'member']),
    username: z.optional(z.string()),
})
export type Account = z.infer<typeof accountSchema>

const storedSchema = z.object({ slots: z.array(z.nullable(accountSchema)), last: z.number() })
type Stored = z.infer<typeof storedSchema>

const KEY = 'fmail:v1:accounts'
const NONE: Stored = { slots: [], last: 0 }

function stored(): Stored {
    try {
        const parsed = storedSchema.safeParse(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
        return parsed.success ? parsed.data : NONE
    } catch {
        return NONE
    }
}

function store(value: Stored) {
    localStorage.setItem(KEY, JSON.stringify(value))
}

export function accountsInBrowser() {
    return stored().slots.flatMap((account, slot) => (account ? [{ slot, account }] : []))
}

export function lastSlot() {
    const { slots, last } = stored()
    if (slots[last]) return last
    const first = slots.findIndex((account) => account !== null)
    return first === -1 ? null : first
}

export function saveAccount(input: Omit<Account, 'id'>) {
    const { slots } = stored()
    const same = slots.findIndex(
        (account) => account?.url === input.url && account.userId === input.userId
    )
    const empty = slots.indexOf(null)
    const slot = same === -1 ? (empty === -1 ? slots.length : empty) : same
    const replaced = same === -1 ? null : slots[same]
    const next = [...slots]
    next[slot] = { ...input, id: replaced?.id ?? crypto.randomUUID() }
    store({ slots: next, last: slot })
    return { slot, replaced }
}

export function rememberPerson(
    slot: number,
    person: Pick<Account, 'name' | 'address' | 'role' | 'username'>
) {
    const { slots } = stored()
    const account = slots[slot]
    if (!account) return
    const next = [...slots]
    next[slot] = { ...account, ...person }
    store({ slots: next, last: slot })
}

export function useRememberPerson(me: Me) {
    useEffect(() => {
        if (!ON_OUR_HOST || place.kind !== 'account') return
        rememberPerson(place.slot, {
            name: me.name.trim(),
            address: me.addresses[0] ?? '',
            role: me.role,
            username: me.username ?? undefined,
        })
    }, [me])
}

export function forgetAccount(slot: number) {
    const { slots, last } = stored()
    const next = slots.map((account, index) => (index === slot ? null : account))
    store({ slots: next, last })
}

export function forgetAll() {
    store(NONE)
}

export type Place =
    | { kind: 'own' }
    | { kind: 'demo'; base: string }
    | { kind: 'account'; base: string; slot: number; account: Account }
    | { kind: 'lobby' }

const ACCOUNT_PATH = /^\/u\/(\d+)(?:\/|$)/u
const DEMO_PATH = /^\/demo(?:\/|$)/u

function placeOnHost(pathname: string): Place {
    if (DEMO_PATH.test(pathname)) return { kind: 'demo', base: '/demo' }
    const found = pathname.match(ACCOUNT_PATH)
    const slot = found ? Number(found[1]) : -1
    const account = stored().slots[slot]
    return account ? { kind: 'account', base: `/u/${slot}`, slot, account } : { kind: 'lobby' }
}

export const place: Place = ON_OUR_HOST ? placeOnHost(location.pathname) : { kind: 'own' }

export const keptFor = (name: string) => {
    if (place.kind === 'account') return `${name}:${place.account.id}`
    return place.kind === 'demo' ? `${name}:demo` : name
}
