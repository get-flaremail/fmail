import Check from 'lucide-react/icons/check'
import Minus from 'lucide-react/icons/minus'
import * as Radix from 'radix-ui/dropdown-menu'
import type { ComponentProps } from 'react'

const ITEM =
    'relative flex h-9 cursor-pointer select-none items-center gap-3 rounded-lg px-3 outline-none data-[disabled]:cursor-default data-[highlighted]:bg-hover data-[disabled]:opacity-50'

function Content({ className = '', ...props }: ComponentProps<typeof Radix.Content>) {
    return (
        <Radix.Portal>
            <Radix.Content
                sideOffset={6}
                collisionPadding={8}
                className={`z-50 min-w-56 rounded-xl bg-raised p-1.5 text-fg shadow-float ${className}`}
                {...props}
            />
        </Radix.Portal>
    )
}

function Item({ className = '', ...props }: ComponentProps<typeof Radix.Item>) {
    return <Radix.Item className={`${ITEM} ${className}`} {...props} />
}

function RadioItem({ children, className = '', ...props }: ComponentProps<typeof Radix.RadioItem>) {
    return (
        <Radix.RadioItem className={`${ITEM} pl-9 ${className}`} {...props}>
            <Radix.ItemIndicator className="absolute left-3">
                <Check size={16} />
            </Radix.ItemIndicator>
            {children}
        </Radix.RadioItem>
    )
}

function CheckboxItem({
    children,
    className = '',
    checked,
    ...props
}: ComponentProps<typeof Radix.CheckboxItem>) {
    return (
        <Radix.CheckboxItem className={`${ITEM} pl-9 ${className}`} checked={checked} {...props}>
            <Radix.ItemIndicator className="absolute left-3">
                {checked === 'indeterminate' ? <Minus size={16} /> : <Check size={16} />}
            </Radix.ItemIndicator>
            {children}
        </Radix.CheckboxItem>
    )
}

function Label({ className = '', ...props }: ComponentProps<typeof Radix.Label>) {
    return <Radix.Label className={`px-3 py-2 text-xs text-muted ${className}`} {...props} />
}

function Separator() {
    return <Radix.Separator className="my-1.5 h-px bg-line" />
}

export const Menu = {
    Root: Radix.Root,
    Trigger: Radix.Trigger,
    Content,
    Item,
    RadioGroup: Radix.RadioGroup,
    RadioItem,
    CheckboxItem,
    Label,
    Separator,
}
