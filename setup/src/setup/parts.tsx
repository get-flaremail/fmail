import { type ComponentProps, type ReactNode, type Ref, useId } from 'react'
import { PRIMARY_LOOK } from '#ui/looks.ts'

export function Card({
    title,
    anchor,
    ref,
    children,
}: {
    title?: string
    anchor?: string
    ref?: Ref<HTMLElement>
    children: ReactNode
}) {
    const titleId = useId()
    return (
        <section
            id={anchor}
            ref={ref}
            aria-labelledby={title ? titleId : undefined}
            className="flex scroll-mt-6 flex-col gap-3 rounded-2xl border border-line-strong bg-raised p-5"
        >
            {title ? (
                <h2 id={titleId} className="font-semibold text-lg">
                    {title}
                </h2>
            ) : null}
            {children}
        </section>
    )
}

export function Actions({ children }: { children: ReactNode }) {
    return <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div>
}

const LINK_BASE = 'inline-flex h-10 shrink-0 items-center justify-center gap-2 font-medium'

const LINK_LOOKS = {
    primary: PRIMARY_LOOK,
    quiet: 'rounded-full px-6 text-accent transition-colors hover:bg-hover',
}

export function OutLink({
    look,
    className = '',
    ...props
}: ComponentProps<'a'> & { look: keyof typeof LINK_LOOKS }) {
    return (
        <a
            target="_blank"
            rel="noreferrer"
            className={`${LINK_BASE} ${LINK_LOOKS[look]} ${className}`}
            {...props}
        />
    )
}
