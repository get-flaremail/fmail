import {
    fieldsOf,
    fieldsText,
    labelChoice,
    PLACE_CHOICES,
    type SearchFields,
    SPANS,
} from '@flaremail/worker/search'
import { type ReactNode, useId, useState } from 'react'
import { PrimaryButton } from '#ui/button.tsx'
import { useLabels } from '@/lib/queries.ts'
import { FIELD } from '@/settings/styles.ts'

function Row({ label, field, children }: { label: string; field: string; children: ReactNode }) {
    return (
        <div className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[7.5rem_1fr]">
            <label htmlFor={field} className="text-muted text-sm">
                {label}
            </label>
            <div className="flex min-w-0 gap-2">{children}</div>
        </div>
    )
}

export function SearchOptions({
    text,
    onSearch,
}: {
    text: string
    onSearch: (text: string) => void
}) {
    const labels = (useLabels().data ?? []).map((label) => label.name)
    const [fields, setFields] = useState(() => fieldsOf(text, labels))
    const id = useId()
    const set = <Key extends keyof SearchFields>(key: Key, value: SearchFields[Key]) =>
        setFields((current) => ({ ...current, [key]: value }))
    const words = (key: 'from' | 'to' | 'subject' | 'words' | 'without', label: string) => (
        <Row label={label} field={`${id}-${key}`}>
            <input
                id={`${id}-${key}`}
                value={fields[key]}
                onChange={(event) => set(key, event.target.value)}
                className={`${FIELD} min-w-0 flex-1`}
            />
        </Row>
    )
    return (
        <form
            className="grid gap-3"
            onSubmit={(event) => {
                event.preventDefault()
                onSearch(fieldsText(fields))
            }}
        >
            {words('from', 'From')}
            {words('to', 'To')}
            {words('subject', 'Subject')}
            {words('words', 'Has the words')}
            {words('without', "Doesn't have")}
            <Row label="Size" field={`${id}-size`}>
                <select
                    id={`${id}-size`}
                    value={fields.size.compare}
                    onChange={(event) =>
                        set('size', {
                            ...fields.size,
                            compare: event.target.value === 'smaller' ? 'smaller' : 'larger',
                        })
                    }
                    className={FIELD}
                >
                    <option value="larger">greater than</option>
                    <option value="smaller">less than</option>
                </select>
                <input
                    type="number"
                    min="0"
                    step="any"
                    aria-label="Size amount"
                    value={fields.size.amount}
                    onChange={(event) =>
                        set('size', { ...fields.size, amount: event.target.value })
                    }
                    className={`${FIELD} w-20 min-w-0 flex-1`}
                />
                <select
                    aria-label="Size unit"
                    value={fields.size.unit}
                    onChange={(event) =>
                        set('size', {
                            ...fields.size,
                            unit: event.target.value === 'KB' ? 'KB' : 'MB',
                        })
                    }
                    className={FIELD}
                >
                    <option value="MB">MB</option>
                    <option value="KB">KB</option>
                </select>
            </Row>
            <Row label="Date within" field={`${id}-within`}>
                <select
                    id={`${id}-within`}
                    value={fields.within}
                    onChange={(event) =>
                        set(
                            'within',
                            SPANS.find((span) => span.label === event.target.value)?.label ??
                                fields.within
                        )
                    }
                    className={FIELD}
                >
                    {SPANS.map((span) => (
                        <option key={span.label} value={span.label}>
                            {span.label}
                        </option>
                    ))}
                </select>
                <input
                    type="date"
                    aria-label="Date"
                    value={fields.date}
                    onChange={(event) => set('date', event.target.value)}
                    className={`${FIELD} min-w-0 flex-1`}
                />
            </Row>
            <Row label="Search" field={`${id}-place`}>
                <select
                    id={`${id}-place`}
                    value={fields.place}
                    onChange={(event) => set('place', event.target.value)}
                    className={`${FIELD} min-w-0 flex-1`}
                >
                    {[...PLACE_CHOICES, ...labels.map(labelChoice)].map((choice) => (
                        <option key={choice.value} value={choice.value}>
                            {choice.label}
                        </option>
                    ))}
                </select>
            </Row>
            <label className="flex w-fit items-center gap-3 py-1">
                <input
                    type="checkbox"
                    checked={fields.attachment}
                    onChange={(event) => set('attachment', event.target.checked)}
                    className="size-4 accent-primary"
                />
                Has attachment
            </label>
            <div className="flex justify-end">
                <PrimaryButton type="submit">Search</PrimaryButton>
            </div>
        </form>
    )
}
