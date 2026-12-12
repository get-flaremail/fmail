import type { Person } from '@flaremail/worker/contract'
import TriangleAlert from 'lucide-react/icons/triangle-alert'
import X from 'lucide-react/icons/x'
import { type ReactNode, type Ref, useId, useState } from 'react'
import { withAddresses } from '@/compose/content.ts'
import type { RecipientFieldName } from '@/compose/store.ts'
import { useContacts } from '@/lib/queries.ts'

const SEPARATORS = /[,;\n]+/u
const MAX_SUGGESTIONS = 6

function same(a: string, b: string) {
    return a.toLowerCase() === b.toLowerCase()
}

function Chip({
    person,
    refused,
    remove,
}: {
    person: Person
    refused: boolean
    remove: () => void
}) {
    return (
        <span
            title={
                refused
                    ? `Cloudflare refused ${person.address} before. It may not be a verified recipient.`
                    : person.address
            }
            className={`inline-flex h-7 max-w-64 items-center gap-1 rounded-full pr-1 pl-2.5 text-sm ${refused ? 'bg-warning-soft text-warning' : 'bg-sunken'}`}
        >
            {refused ? (
                <TriangleAlert size={14} className="shrink-0" aria-label="Refused before" />
            ) : null}
            <span className="truncate">{person.name || person.address}</span>
            <button
                type="button"
                aria-label={`Remove ${person.address}`}
                onClick={remove}
                className="grid size-5 shrink-0 place-items-center rounded-full hover:bg-hover"
            >
                <X size={12} />
            </button>
        </span>
    )
}

const LABELS: Record<RecipientFieldName, string> = { to: 'To', cc: 'Cc', bcc: 'Bcc' }

export function RecipientField({
    field,
    people,
    onChange,
    text,
    onTextChange,
    refused,
    after,
    inputRef,
}: {
    field: RecipientFieldName
    people: readonly Person[]
    onChange: (people: Person[]) => void
    text: string
    onTextChange: (text: string) => void
    refused: ReadonlySet<string>
    after?: ReactNode
    inputRef?: Ref<HTMLInputElement>
}) {
    const [open, setOpen] = useState(false)
    const [active, setActive] = useState(0)
    const contacts = useContacts()
    const inputId = useId()
    const listId = useId()
    const query = text.trim().toLowerCase()
    const suggestions = query
        ? (contacts.data ?? [])
              .filter(
                  (contact) =>
                      (contact.address.includes(query) ||
                          contact.name.toLowerCase().includes(query)) &&
                      !people.some((person) => same(person.address, contact.address))
              )
              .slice(0, MAX_SUGGESTIONS)
        : []
    const showing = open && suggestions.length > 0

    const add = (entries: readonly string[]) => {
        const { added, rest } = withAddresses(people, entries)
        if (added.length > 0) onChange([...people, ...added])
        onTextChange(rest)
    }
    const pick = (person: Person) => {
        onChange([...people, { name: person.name, address: person.address }])
        onTextChange('')
        setOpen(false)
    }

    return (
        <div className="flex items-start gap-2 border-line border-b px-4 py-1">
            <label htmlFor={inputId} className="w-8 shrink-0 pt-1.5 text-muted text-sm">
                {LABELS[field]}
            </label>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                {people.map((person) => (
                    <Chip
                        key={person.address}
                        person={person}
                        refused={refused.has(person.address.toLowerCase())}
                        remove={() =>
                            onChange(people.filter((other) => !same(other.address, person.address)))
                        }
                    />
                ))}
                <div className="relative min-w-40 flex-1">
                    <input
                        id={inputId}
                        ref={inputRef}
                        name={field}
                        role="combobox"
                        aria-expanded={showing}
                        aria-controls={listId}
                        aria-autocomplete="list"
                        aria-activedescendant={showing ? `${listId}-${active}` : undefined}
                        autoComplete="off"
                        value={text}
                        onChange={(event) => {
                            onTextChange(event.target.value)
                            setOpen(true)
                            setActive(0)
                        }}
                        onKeyDown={(event) => {
                            const chosen = suggestions[active]
                            if (showing && event.key === 'ArrowDown') {
                                event.preventDefault()
                                setActive((active + 1) % suggestions.length)
                            } else if (showing && event.key === 'ArrowUp') {
                                event.preventDefault()
                                setActive((active - 1 + suggestions.length) % suggestions.length)
                            } else if (
                                showing &&
                                chosen &&
                                (event.key === 'Enter' || event.key === 'Tab')
                            ) {
                                event.preventDefault()
                                pick(chosen)
                            } else if (
                                text.trim() &&
                                (event.key === 'Enter' || event.key === ',' || event.key === ';')
                            ) {
                                event.preventDefault()
                                add([text])
                            } else if (
                                event.key === 'Backspace' &&
                                text === '' &&
                                people.length > 0
                            ) {
                                onChange(people.slice(0, -1))
                            } else if (event.key === 'Escape') {
                                setOpen(false)
                            }
                        }}
                        onPaste={(event) => {
                            const pasted = event.clipboardData.getData('text')
                            if (!SEPARATORS.test(pasted)) return
                            event.preventDefault()
                            add([text, ...pasted.split(SEPARATORS)])
                        }}
                        onBlur={() => {
                            setOpen(false)
                            if (text.trim()) add([text])
                        }}
                        className="h-8 w-full bg-transparent outline-none"
                    />
                    {showing ? (
                        <div
                            id={listId}
                            role="listbox"
                            aria-label="Suggestions"
                            className="absolute top-full left-0 z-20 mt-1 w-80 rounded-xl bg-raised p-1 shadow-float"
                        >
                            {suggestions.map((contact, index) => (
                                <div
                                    key={contact.address}
                                    id={`${listId}-${index}`}
                                    role="option"
                                    tabIndex={-1}
                                    aria-selected={index === active}
                                    onMouseDown={(event) => {
                                        event.preventDefault()
                                        pick(contact)
                                    }}
                                    className="flex cursor-pointer flex-col rounded-lg px-3 py-1.5 aria-selected:bg-hover"
                                >
                                    <span className="truncate text-sm">
                                        {contact.name || contact.address}
                                    </span>
                                    {contact.name ? (
                                        <span className="truncate text-muted text-xs">
                                            {contact.address}
                                        </span>
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    ) : null}
                </div>
            </div>
            {after}
        </div>
    )
}
