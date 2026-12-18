import { SHORTCUTS } from '../../facts.ts'

type Place = (typeof SHORTCUTS)[number]['where']

// MDX is not type checked, so a place that has no keys stops the build
export function keysIn(place: Place) {
    const rows = SHORTCUTS.filter((shortcut) => shortcut.where === place).map((shortcut) => [
        { keys: shortcut.keys },
        shortcut.label,
    ])
    if (rows.length === 0) throw new Error(`The mail app has no keys for the place "${place}"`)
    return rows
}
