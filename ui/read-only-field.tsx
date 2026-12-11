export function ReadOnlyField({
    label,
    value,
    className = '',
}: {
    label: string
    value: string
    className?: string
}) {
    return (
        <input
            readOnly={true}
            aria-label={label}
            value={value}
            onFocus={(event) => event.currentTarget.select()}
            className={`min-w-0 bg-transparent outline-none ${className}`}
        />
    )
}
