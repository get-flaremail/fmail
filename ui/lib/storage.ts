import type { StateStorage } from 'zustand/middleware'

// The browser's storage throws when it is turned off, and when it is full
function guarded(storage: () => Storage): StateStorage {
    return {
        getItem: (name) => {
            try {
                return storage().getItem(name)
            } catch {
                return null
            }
        },
        setItem: (name, value) => {
            try {
                storage().setItem(name, value)
            } catch {}
        },
        removeItem: (name) => {
            try {
                storage().removeItem(name)
            } catch {}
        },
    }
}

export const browserStorage = guarded(() => localStorage)

export const tabStorage = guarded(() => sessionStorage)
