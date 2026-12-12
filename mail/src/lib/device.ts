import type { ThisDevice } from '@/lib/connection.ts'

const BROWSERS: readonly [RegExp, string][] = [
    [/Edg\//u, 'Edge'],
    [/OPR\//u, 'Opera'],
    [/Firefox\//u, 'Firefox'],
    [/Chrome\//u, 'Chrome'],
    [/Safari\//u, 'Safari'],
]
const SYSTEMS: readonly [RegExp, string][] = [
    [/iPhone|iPad|iPod/u, 'iOS'],
    [/Android/u, 'Android'],
    [/Mac OS X|Macintosh/u, 'macOS'],
    [/Windows/u, 'Windows'],
    [/CrOS/u, 'ChromeOS'],
    [/Linux/u, 'Linux'],
]

export function thisDevice(): ThisDevice {
    const agent = navigator.userAgent
    const browser = BROWSERS.find(([pattern]) => pattern.test(agent))?.[1] ?? 'A browser'
    const system = SYSTEMS.find(([pattern]) => pattern.test(agent))?.[1]
    return { name: system ? `${browser} on ${system}` : browser, platform: 'web' }
}
