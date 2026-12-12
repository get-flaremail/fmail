import type { Me } from '@flaremail/worker/contract'
import { passwordKey } from '@flaremail/worker/password'
import { forgetComposers, saveComposers } from '@/compose/store.ts'
import {
    accountsInBrowser,
    forgetAccount,
    forgetAll,
    keptFor,
    ON_OUR_HOST,
    place,
} from '@/hosted/accounts.ts'
import { connectTo, isSignedOut, type Mailbox, mailbox } from '@/lib/connection.ts'
import { thisDevice } from '@/lib/device.ts'
import { useMe } from '@/lib/queries.ts'

export type Session =
    | { kind: 'checking' }
    | { kind: 'signedIn'; me: Me }
    | { kind: 'signedOut' }
    | { kind: 'unreachable'; error: Error; retry: () => void }

export function useSession(): Session {
    const me = useMe()
    if (me.error && isSignedOut(me.error)) return { kind: 'signedOut' }
    if (me.data) return { kind: 'signedIn', me: me.data }
    if (me.error) return { kind: 'unreachable', error: me.error, retry: me.refetch }
    return { kind: 'checking' }
}

const SHARED = 'fmail:v1:session'
const own = new BroadcastChannel(keptFor(SHARED))
const everyone = keptFor(SHARED) === SHARED ? own : new BroadcastChannel(SHARED)
for (const channel of new Set([own, everyone])) {
    channel.addEventListener('message', () => location.reload())
}

export function startNewSession(url: string, reach: 'account' | 'everyone' = 'account') {
    const channel = reach === 'everyone' ? everyone : own
    channel.postMessage('changed')
    location.replace(url)
}

export async function signInWithLink(code: string) {
    await mailbox.signInWithCode(code, thisDevice())
    startNewSession('/inbox')
}

export async function keyOf(
    connection: Mailbox,
    { username, password }: { username: string; password: string }
) {
    const { salt, rounds } = await connection.passwordParams(username)
    return passwordKey({ password, salt, rounds })
}

export async function signInWithPassword(input: { username: string; password: string }) {
    const key = await keyOf(mailbox, input)
    await mailbox.logIn({ username: input.username, key, device: thisDevice() })
    startNewSession('/inbox')
}

export async function signOut() {
    await saveComposers()
    try {
        await mailbox.signOut()
    } catch (error) {
        if (!isSignedOut(error)) throw error
    }
    forgetComposers()
    if (ON_OUR_HOST && place.kind === 'account') forgetAccount(place.slot)
    startNewSession('/')
}

export async function signOutOfAll() {
    await saveComposers()
    await Promise.all(
        accountsInBrowser().map(({ account }) =>
            connectTo({ origin: account.url, proof: { kind: 'token', token: account.token } })
                .signOut()
                .catch(() => undefined)
        )
    )
    forgetComposers()
    forgetAll()
    startNewSession('/', 'everyone')
}
