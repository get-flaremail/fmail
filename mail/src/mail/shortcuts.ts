import type { ThreadId } from '@flaremail/worker/contract'
import { useEffect, useEffectEvent, useState } from 'react'

export const SHORTCUTS = [
    { id: 'compose', keys: ['c'], label: 'Write a new message', where: 'anywhere' },
    { id: 'search', keys: ['/'], label: 'Search mail', where: 'anywhere' },
    { id: 'inbox', keys: ['g', 'i'], label: 'Go to the inbox', where: 'anywhere' },
    { id: 'help', keys: ['?'], label: 'Show these shortcuts', where: 'anywhere' },
    { id: 'next', keys: ['j'], label: 'Older conversation', where: 'both' },
    { id: 'previous', keys: ['k'], label: 'Newer conversation', where: 'both' },
    { id: 'archive', keys: ['e'], label: 'Archive', where: 'both' },
    { id: 'trash', keys: ['#'], label: 'Move to the trash', where: 'both' },
    { id: 'star', keys: ['s'], label: 'Star, or remove the star', where: 'both' },
    { id: 'label', keys: ['l'], label: 'Labels', where: 'both' },
    { id: 'select', keys: ['x'], label: 'Select the conversation', where: 'list' },
    { id: 'reply', keys: ['r'], label: 'Reply', where: 'conversation' },
    { id: 'replyAll', keys: ['a'], label: 'Reply all', where: 'conversation' },
    { id: 'forward', keys: ['f'], label: 'Forward', where: 'conversation' },
    { id: 'back', keys: ['u'], label: 'Back to the list', where: 'conversation' },
] as const

export type ShortcutId = (typeof SHORTCUTS)[number]['id']
export type ShortcutPlace = (typeof SHORTCUTS)[number]['where']

const handlers = new Map<ShortcutId, (() => void)[]>()

export function useShortcuts<const Id extends ShortcutId>(
    ids: readonly Id[],
    handle: (id: Id) => void
) {
    const [stableIds, setStableIds] = useState(ids)
    if (stableIds.join(' ') !== ids.join(' ')) setStableIds(ids)
    const onShortcut = useEffectEvent(handle)
    useEffect(() => {
        const own = stableIds.map((id) => ({ id, run: () => onShortcut(id) }))
        for (const { id, run } of own) handlers.set(id, [...(handlers.get(id) ?? []), run])
        return () => {
            for (const { id, run } of own) {
                handlers.set(
                    id,
                    (handlers.get(id) ?? []).filter((item) => item !== run)
                )
            }
        }
    }, [stableIds])
}

const SECOND_KEY_MS = 1500
const FIRST_KEYS = new Set<string>(
    SHORTCUTS.filter((shortcut) => shortcut.keys.length > 1).map((shortcut) => shortcut.keys[0])
)
const NOT_TEXT = new Set([
    'checkbox',
    'radio',
    'button',
    'submit',
    'reset',
    'range',
    'color',
    'file',
])
const KEYS_OF_ITS_OWN = '[role="dialog"], [role="alertdialog"], [role="menu"], [data-composer]'

let firstKey: { key: string; at: number } | null = null

function isTyping(target: Element) {
    if (target instanceof HTMLInputElement) return !NOT_TEXT.has(target.type)
    return (
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
    )
}

function shortcutOf(keys: readonly string[]) {
    return SHORTCUTS.find(
        (shortcut) =>
            shortcut.keys.length === keys.length &&
            shortcut.keys.every((key, index) => key === keys[index])
    )
}

function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
    const { target } = event
    if (target instanceof Element && (isTyping(target) || target.closest(KEYS_OF_ITS_OWN))) return
    const now = Date.now()
    const keys =
        firstKey && now - firstKey.at < SECOND_KEY_MS ? [firstKey.key, event.key] : [event.key]
    firstKey = null
    const shortcut = shortcutOf(keys)
    if (!shortcut) {
        if (keys.length === 1 && FIRST_KEYS.has(event.key)) firstKey = { key: event.key, at: now }
        return
    }
    const run = handlers.get(shortcut.id)?.at(-1)
    if (!run) return
    event.preventDefault()
    run()
}

export function useKeyboard() {
    useEffect(() => {
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [])
}

let listOrder: readonly ThreadId[] = []

export function showListOrder(ids: readonly ThreadId[]) {
    listOrder = ids
}

export function neighborOf(id: ThreadId, step: 1 | -1): ThreadId | undefined {
    const at = listOrder.indexOf(id)
    return at === -1 ? undefined : listOrder[at + step]
}
