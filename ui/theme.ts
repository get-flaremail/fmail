import { useSyncExternalStore } from 'react'

export type Theme = 'system' | 'light' | 'dark'

const systemDark = matchMedia('(prefers-color-scheme: dark)')

function followSystem(listener: () => void) {
    systemDark.addEventListener('change', listener)
    return () => systemDark.removeEventListener('change', listener)
}

export function useDarkTheme(choice: Theme) {
    const systemIsDark = useSyncExternalStore(followSystem, () => systemDark.matches)
    return choice === 'dark' || (choice === 'system' && systemIsDark)
}

export function followTheme(read: () => Theme, subscribe: (listener: () => void) => void) {
    const apply = () => {
        const theme = read()
        const dark = theme === 'dark' || (theme === 'system' && systemDark.matches)
        document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    subscribe(apply)
    systemDark.addEventListener('change', apply)
}
