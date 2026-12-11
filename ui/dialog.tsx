import * as Alert from 'radix-ui/alert-dialog'
import * as Radix from 'radix-ui/dialog'
import type { ComponentProps, ReactNode } from 'react'
import { PrimaryButton, QuietButton } from './button.tsx'

const OVERLAY = 'fixed inset-0 z-40 bg-black/40'
const CONTENT =
    '-translate-x-1/2 -translate-y-1/2 fixed top-1/2 left-1/2 z-50 rounded-2xl bg-raised p-6 text-fg shadow-float'
const WIDTHS = {
    form: 'w-[min(26rem,calc(100vw-2rem))]',
    wide: 'w-[min(44rem,calc(100vw-2rem))]',
}

export type Opening =
    | { trigger: ReactNode }
    | { open: boolean; onOpenChange: (open: boolean) => void }

function rootProps(opening: Opening) {
    return 'trigger' in opening ? {} : { open: opening.open, onOpenChange: opening.onOpenChange }
}

export function ConfirmDialog({
    opening,
    title,
    text,
    confirm,
    onConfirm,
}: {
    opening: Opening
    title: string
    text: string
    confirm: string
    onConfirm: () => void
}) {
    return (
        <Alert.Root {...rootProps(opening)}>
            {'trigger' in opening ? (
                <Alert.Trigger asChild={true}>{opening.trigger}</Alert.Trigger>
            ) : null}
            <Alert.Portal>
                <Alert.Overlay className={OVERLAY} />
                <Alert.Content className={`${CONTENT} ${WIDTHS.form}`}>
                    <Alert.Title className="font-semibold text-lg">{title}</Alert.Title>
                    <Alert.Description className="mt-2 text-muted">{text}</Alert.Description>
                    <div className="mt-6 flex justify-end gap-2">
                        <Alert.Cancel asChild={true}>
                            <QuietButton>Cancel</QuietButton>
                        </Alert.Cancel>
                        <Alert.Action asChild={true}>
                            <PrimaryButton onClick={onConfirm}>{confirm}</PrimaryButton>
                        </Alert.Action>
                    </div>
                </Alert.Content>
            </Alert.Portal>
        </Alert.Root>
    )
}

export function FormDialog({
    opening,
    title,
    size = 'form',
    children,
}: {
    opening: Opening
    title: string
    size?: keyof typeof WIDTHS
    children: ReactNode
}) {
    return (
        <Radix.Root {...rootProps(opening)}>
            {'trigger' in opening ? (
                <Radix.Trigger asChild={true}>{opening.trigger}</Radix.Trigger>
            ) : null}
            <Radix.Portal>
                <Radix.Overlay className={OVERLAY} />
                <Radix.Content
                    className={`${CONTENT} ${WIDTHS[size]}`}
                    aria-describedby={undefined}
                >
                    <Radix.Title className="font-semibold text-lg">{title}</Radix.Title>
                    {children}
                </Radix.Content>
            </Radix.Portal>
        </Radix.Root>
    )
}

export function DialogClose(props: ComponentProps<typeof Radix.Close>) {
    return <Radix.Close {...props} />
}
