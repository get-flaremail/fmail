import type { Label } from '@flaremail/worker/contract'
import { useLocation, useNavigate } from '@tanstack/react-router'
import EllipsisVertical from 'lucide-react/icons/ellipsis-vertical'
import Plus from 'lucide-react/icons/plus'
import { useState } from 'react'
import { IconButton } from '#ui/button.tsx'
import { ConfirmDialog } from '#ui/dialog.tsx'
import { Menu } from '#ui/menu.tsx'
import { LabelDialog } from '@/labels/label-dialog.tsx'
import { useDeleteLabel } from '@/labels/labels.ts'

export function NewLabelButton() {
    const [creating, setCreating] = useState(false)
    return (
        <>
            <IconButton label="New label" size="small" onClick={() => setCreating(true)}>
                <Plus size={16} />
            </IconButton>
            <LabelDialog editing={{ kind: 'new' }} open={creating} onOpenChange={setCreating} />
        </>
    )
}

type Dialog = 'none' | 'edit' | 'delete'

export function LabelOptions({ label }: { label: Label }) {
    const [dialog, setDialog] = useState<Dialog>('none')
    const deleting = useDeleteLabel()
    const navigate = useNavigate()
    const path = useLocation({ select: (location) => location.pathname })
    const own = `/label/${label.id}`
    const showsIt = path === own || path.startsWith(`${own}/`)
    const close = (open: boolean) => {
        if (!open) setDialog('none')
    }
    return (
        <>
            <Menu.Root>
                <Menu.Trigger asChild={true}>
                    <IconButton
                        label={`Options for ${label.name}`}
                        size="small"
                        className="absolute top-0 right-3 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
                    >
                        <EllipsisVertical size={16} />
                    </IconButton>
                </Menu.Trigger>
                <Menu.Content align="start">
                    <Menu.Item onSelect={() => setDialog('edit')}>Edit</Menu.Item>
                    <Menu.Item onSelect={() => setDialog('delete')}>Delete</Menu.Item>
                </Menu.Content>
            </Menu.Root>
            <LabelDialog
                editing={{ kind: 'existing', label }}
                open={dialog === 'edit'}
                onOpenChange={close}
            />
            <ConfirmDialog
                opening={{ open: dialog === 'delete', onOpenChange: close }}
                title={`Delete the label “${label.name}”?`}
                text="Its conversations stay where they are. Only the label goes."
                confirm="Delete"
                onConfirm={() => {
                    if (showsIt) navigate({ to: '/$view', params: { view: 'inbox' } })
                    deleting.mutate(label)
                }}
            />
        </>
    )
}
