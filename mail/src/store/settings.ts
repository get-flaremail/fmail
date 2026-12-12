import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { browserStorage } from '#ui/lib/storage.ts'
import type { Theme } from '#ui/theme.ts'

export type SidebarState = 'open' | 'closed'

export type ImageChoice = 'show' | 'ask'

export const THEMES: readonly { theme: Theme; label: string }[] = [
    { theme: 'system', label: 'Same as the system' },
    { theme: 'light', label: 'Light' },
    { theme: 'dark', label: 'Dark' },
]

export const IMAGE_CHOICES: readonly { images: ImageChoice; label: string }[] = [
    { images: 'show', label: 'Show images' },
    { images: 'ask', label: 'Ask before showing images from the web' },
]

interface Settings {
    theme: Theme
    sidebar: SidebarState
    images: ImageChoice
    setTheme: (theme: Theme) => void
    setImages: (images: ImageChoice) => void
    toggleSidebar: () => void
}

const SETTINGS_KEY = 'fmail:v1:settings'

export const useSettings = create<Settings>()(
    persist(
        (set) => ({
            theme: 'system',
            sidebar: 'open',
            images: 'show',
            setTheme: (theme) => set({ theme }),
            setImages: (images) => set({ images }),
            toggleSidebar: () =>
                set((settings) => ({ sidebar: settings.sidebar === 'open' ? 'closed' : 'open' })),
        }),
        {
            name: SETTINGS_KEY,
            storage: createJSONStorage(() => browserStorage),
            version: 1,
            partialize: ({ theme, sidebar, images }) => ({ theme, sidebar, images }),
        }
    )
)

globalThis.addEventListener('storage', (event) => {
    if (event.key === SETTINGS_KEY) useSettings.persist.rehydrate()
})
