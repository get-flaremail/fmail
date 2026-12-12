import type { ReactNode } from 'react'

export function SettingsPart({
    title,
    about,
    children,
}: {
    title: string
    about?: string
    children: ReactNode
}) {
    return (
        <section aria-label={title} className="border-line border-b py-6 last:border-b-0">
            <h2 className="font-semibold">{title}</h2>
            {about ? <p className="mt-1 max-w-2xl text-muted text-sm">{about}</p> : null}
            <div className="mt-4">{children}</div>
        </section>
    )
}

export function Choices<T extends string>({
    name,
    choices,
    value,
    onChange,
}: {
    name: string
    choices: readonly { value: T; label: string }[]
    value: T
    onChange: (value: T) => void
}) {
    return (
        <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">{name}</legend>
            {choices.map((choice) => (
                <label key={choice.value} className="flex items-center gap-3">
                    <input
                        type="radio"
                        name={name}
                        checked={value === choice.value}
                        onChange={() => onChange(choice.value)}
                        className="size-4 accent-[var(--primary)]"
                    />
                    {choice.label}
                </label>
            ))}
        </fieldset>
    )
}
