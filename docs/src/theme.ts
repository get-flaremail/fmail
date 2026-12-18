export type ThemeChoice = 'system' | 'light' | 'dark'

export const THEME_KEY = 'fmail:v1:site-theme'

export const NIGHT_MEDIA: Record<ThemeChoice, string> = {
    system: '(prefers-color-scheme: dark) and (scripting: enabled)',
    light: 'not all',
    dark: 'all',
}
