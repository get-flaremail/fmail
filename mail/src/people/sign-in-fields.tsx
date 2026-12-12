import { PASSWORD_MIN_LENGTH } from '@flaremail/worker/contract'
import { useId } from 'react'
import { FIELD, FIELD_LABEL } from '@/settings/styles.ts'

type Whose = 'own' | 'other'

export function UsernameField({
    value,
    onChange,
    autoFocus = false,
    whose = 'own',
}: {
    value: string
    onChange: (value: string) => void
    autoFocus?: boolean
    whose?: Whose
}) {
    const id = useId()
    return (
        <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className={FIELD_LABEL}>
                Username
            </label>
            <input
                id={id}
                value={value}
                required={true}
                maxLength={32}
                autoComplete={whose === 'own' ? 'username' : 'off'}
                autoCapitalize="none"
                spellCheck={false}
                // biome-ignore lint/a11y/noAutofocus: a form that opens to be filled in
                autoFocus={autoFocus}
                onChange={(event) => onChange(event.target.value)}
                className={FIELD}
            />
        </div>
    )
}

export function PasswordField({
    label,
    kind,
    value,
    onChange,
    hint,
    whose = 'own',
}: {
    label: string
    kind: 'current' | 'new' | 'new or none'
    value: string
    onChange: (value: string) => void
    hint?: string
    whose?: Whose
}) {
    const id = useId()
    const hintId = useId()
    return (
        <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className={FIELD_LABEL}>
                {label}
            </label>
            <input
                id={id}
                type="password"
                value={value}
                required={kind !== 'new or none'}
                minLength={kind === 'current' ? undefined : PASSWORD_MIN_LENGTH}
                maxLength={200}
                autoComplete={autoCompleteOf(kind, whose)}
                aria-describedby={hint ? hintId : undefined}
                onChange={(event) => onChange(event.target.value)}
                className={FIELD}
            />
            {hint ? (
                <p id={hintId} className="text-muted text-xs">
                    {hint}
                </p>
            ) : null}
        </div>
    )
}

function autoCompleteOf(kind: 'current' | 'new' | 'new or none', whose: Whose) {
    if (whose === 'other') return 'off'
    return kind === 'current' ? 'current-password' : 'new-password'
}

export function SavedUsername({ username }: { username: string }) {
    return (
        <input
            type="text"
            name="username"
            autoComplete="username"
            value={username}
            readOnly={true}
            hidden={true}
        />
    )
}
