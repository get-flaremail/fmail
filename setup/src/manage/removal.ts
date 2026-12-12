import type { Removal } from '@flaremail/worker/setup/model'
import { type RemoveStep, removeFromCloudflare } from '@flaremail/worker/setup/remove'
import { useSyncExternalStore } from 'react'
import { forgetChoices, setup, updateChoices } from '@/lib/host.ts'

export type RemovalState =
    | { kind: 'idle' }
    | { kind: 'running'; step: RemoveStep | null }
    | { kind: 'failed'; message: string }
    | { kind: 'done'; removal: Removal }

let removalState: RemovalState = { kind: 'idle' }
const removalListeners = new Set<() => void>()

function setRemovalState(next: RemovalState) {
    removalState = next
    for (const listener of removalListeners) listener()
}

export const useRemovalState = () =>
    useSyncExternalStore(
        (listener) => {
            removalListeners.add(listener)
            return () => {
                removalListeners.delete(listener)
            }
        },
        () => removalState
    )

export async function runRemoval(removal: Removal) {
    if (removalState.kind === 'running') return
    setRemovalState({ kind: 'running', step: null })
    updateChoices({ stage: { kind: 'removing', removal } })
    setup.stop()
    try {
        await removeFromCloudflare(setup.context, removal, (step) =>
            setRemovalState({ kind: 'running', step })
        )
        forgetChoices()
        setRemovalState({ kind: 'done', removal })
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setRemovalState({ kind: 'failed', message })
    }
}
