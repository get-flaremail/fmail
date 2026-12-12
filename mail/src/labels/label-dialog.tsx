import { type Label, type LabelColor, labelColorSchema } from '@flaremail/worker/contract'
import { useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { DialogClose, FormDialog } from '#ui/dialog.tsx'
import { LABEL_STYLES } from '@/labels/colors.ts'
import { useCreateLabel, useEditLabel } from '@/labels/labels.ts'
import { problemOf } from '@/lib/connection.ts'

export type Editing = { kind: 'new' } | { kind: 'existing'; label: Label }

const COLORS = labelColorSchema.options

function LabelForm({
    editing,
    close,
    onSaved,
}: {
    editing: Editing
    close: () => void
    onSaved: (label: Label) => void
}) {
    const current = editing.kind === 'existing' ? editing.label : null
    const [name, setName] = useState(current?.name ?? '')
    const [color, setColor] = useState<LabelColor>(current?.color ?? 'blue')
    const create = useCreateLabel()
    const edit = useEditLabel()
    const saving = editing.kind === 'new' ? create : edit
    const nameId = useId()
    const done = (label: Label) => {
        onSaved(label)
        close()
    }
    return (
        <form
            className="mt-4 flex flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault()
                const label = { name: name.trim(), color }
                if (editing.kind === 'new') create.mutate(label, { onSuccess: done })
                else edit.mutate({ id: editing.label.id, patch: label }, { onSuccess: done })
            }}
        >
            <div className="flex flex-col gap-1.5">
                <label htmlFor={nameId} className="font-medium text-muted text-xs">
                    Name
                </label>
                <input
                    id={nameId}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={80}
                    required={true}
                    // biome-ignore lint/a11y/noAutofocus: the dialog opens to type a name
                    autoFocus={true}
                    className="h-10 rounded-lg border border-line-strong bg-transparent px-3 outline-none focus:border-primary"
                />
            </div>
            <fieldset className="flex flex-col gap-2">
                <legend className="mb-1.5 font-medium text-muted text-xs">Color</legend>
                <div className="flex flex-wrap gap-2">
                    {COLORS.map((option) => (
                        <label key={option} title={LABEL_STYLES[option].name} className="relative">
                            <input
                                type="radio"
                                name="color"
                                value={option}
                                checked={color === option}
                                onChange={() => setColor(option)}
                                aria-label={LABEL_STYLES[option].name}
                                className="peer absolute inset-0 opacity-0"
                            />
                            <span
                                className={`block size-7 rounded-full ring-offset-2 ring-offset-raised peer-checked:ring-2 peer-checked:ring-fg peer-focus-visible:outline-2 peer-focus-visible:outline-primary ${LABEL_STYLES[option].swatch}`}
                            />
                        </label>
                    ))}
                </div>
            </fieldset>
            {saving.error ? (
                <p role="alert" className="text-danger text-sm">
                    {problemOf(saving.error)}
                </p>
            ) : null}
            <div className="mt-2 flex justify-end gap-2">
                <DialogClose asChild={true}>
                    <QuietButton>Cancel</QuietButton>
                </DialogClose>
                <PrimaryButton type="submit" disabled={saving.isPending || !name.trim()}>
                    {editing.kind === 'new' ? 'Create' : 'Save'}
                </PrimaryButton>
            </div>
        </form>
    )
}

export function LabelDialog({
    editing,
    open,
    onOpenChange,
    onSaved = () => undefined,
}: {
    editing: Editing
    open: boolean
    onOpenChange: (open: boolean) => void
    onSaved?: (label: Label) => void
}) {
    return (
        <FormDialog
            opening={{ open, onOpenChange }}
            title={editing.kind === 'new' ? 'New label' : 'Edit label'}
        >
            <LabelForm editing={editing} close={() => onOpenChange(false)} onSaved={onSaved} />
        </FormDialog>
    )
}
