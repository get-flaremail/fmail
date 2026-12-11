import type { ComponentProps } from 'react'
import { PRIMARY_LOOK } from './looks.ts'

const BASE = 'inline-flex items-center justify-center gap-2 font-medium disabled:opacity-60'
const ONE_LINE = 'h-10 shrink-0'

export function PrimaryButton({ className = '', ...props }: ComponentProps<'button'>) {
    return (
        <button
            type="button"
            className={`${BASE} ${ONE_LINE} ${PRIMARY_LOOK} ${className}`}
            {...props}
        />
    )
}

export function QuietButton({
    className = '',
    multiline = false,
    ...props
}: ComponentProps<'button'> & { multiline?: boolean }) {
    return (
        <button
            type="button"
            className={`${BASE} ${multiline ? 'min-h-10 py-2 text-left wrap-anywhere' : ONE_LINE} rounded-full px-6 text-accent transition-colors enabled:hover:bg-hover ${className}`}
            {...props}
        />
    )
}

export function IconButton({
    label,
    size = 'normal',
    className = '',
    ...props
}: ComponentProps<'button'> & { label: string; size?: 'normal' | 'small' }) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            className={`grid shrink-0 place-items-center rounded-full text-muted transition-colors enabled:hover:bg-hover disabled:opacity-40 ${size === 'small' ? 'size-8' : 'size-10'} ${className}`}
            {...props}
        />
    )
}
