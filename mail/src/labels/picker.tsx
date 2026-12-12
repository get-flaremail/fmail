import type { ThreadSummary } from '@flaremail/worker/contract'
import Plus from 'lucide-react/icons/plus'
import Tag from 'lucide-react/icons/tag'
import { useState } from 'react'
import { IconButton } from '#ui/button.tsx'
import { Menu } from '#ui/menu.tsx'
import { LABEL_STYLES } from '@/labels/colors.ts'
import { LabelDialog } from '@/labels/label-dialog.tsx'
import { useLabels } from '@/lib/queries.ts'
import { useLabelActions } from '@/mail/actions.ts'

export function LabelPicker({
    threads,
    menu,
}: {
    threads: readonly ThreadSummary[]
    menu: { open: boolean; onOpenChange: (open: boolean) => void }
}) {
    const labels = useLabels()
    const labelAction = useLabelActions()
    const [creating, setCreating] = useState(false)
    return (
        <>
            <Menu.Root open={menu.open} onOpenChange={menu.onOpenChange}>
                <Menu.Trigger asChild={true}>
                    <IconButton label="Labels">
                        <Tag size={18} />
                    </IconButton>
                </Menu.Trigger>
                <Menu.Content
                    align="start"
                    className="max-h-[min(28rem,var(--radix-dropdown-menu-content-available-height))] max-w-72 overflow-y-auto"
                >
                    <Menu.Label>Label as</Menu.Label>
                    {(labels.data ?? []).map((label) => {
                        const count = threads.filter((thread) =>
                            thread.labels.includes(label.id)
                        ).length
                        const checked =
                            count === 0 ? false : count === threads.length || 'indeterminate'
                        return (
                            <Menu.CheckboxItem
                                key={label.id}
                                checked={checked}
                                onSelect={(event) => {
                                    event.preventDefault()
                                    labelAction({
                                        threads,
                                        action: checked === true ? 'unlabel' : 'label',
                                        label,
                                    })
                                }}
                            >
                                <span
                                    className={`size-2.5 shrink-0 rounded-full ${LABEL_STYLES[label.color].swatch}`}
                                />
                                <span className="truncate">{label.name}</span>
                            </Menu.CheckboxItem>
                        )
                    })}
                    {labels.data?.length ? <Menu.Separator /> : null}
                    <Menu.Item onSelect={() => setCreating(true)}>
                        <Plus size={16} />
                        New label
                    </Menu.Item>
                </Menu.Content>
            </Menu.Root>
            <LabelDialog
                editing={{ kind: 'new' }}
                open={creating}
                onOpenChange={setCreating}
                onSaved={(label) => labelAction({ threads, action: 'label', label })}
            />
        </>
    )
}
