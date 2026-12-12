import { QuietButton } from '#ui/button.tsx'
import { DialogClose, FormDialog } from '#ui/dialog.tsx'
import { SHORTCUTS, type ShortcutPlace } from '@/mail/shortcuts.ts'

const PLACES: readonly { where: ShortcutPlace; title: string }[] = [
    { where: 'anywhere', title: 'Anywhere' },
    { where: 'both', title: 'In a list or a conversation' },
    { where: 'list', title: 'In a list' },
    { where: 'conversation', title: 'In a conversation' },
]

const KEY =
    'inline-grid min-w-6 place-items-center rounded border border-line-strong bg-sunken px-1.5 font-mono text-xs'

export function ShortcutsDialog({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    return (
        <FormDialog opening={{ open, onOpenChange }} title="Keyboard shortcuts" size="wide">
            <div className="mt-4 grid max-h-[70vh] gap-x-8 gap-y-5 overflow-y-auto sm:grid-cols-2">
                {PLACES.map((place) => (
                    <section key={place.where} aria-label={place.title}>
                        <h3 className="mb-2 font-semibold text-muted text-xs">{place.title}</h3>
                        <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5 text-sm">
                            {SHORTCUTS.filter((shortcut) => shortcut.where === place.where).map(
                                (shortcut) => (
                                    <div key={shortcut.id} className="contents">
                                        <dt className="flex items-center gap-1 text-muted text-xs">
                                            {shortcut.keys.map((key, index) => (
                                                <span key={key} className="contents">
                                                    {index > 0 ? 'then' : null}
                                                    <kbd className={KEY}>{key}</kbd>
                                                </span>
                                            ))}
                                        </dt>
                                        <dd>{shortcut.label}</dd>
                                    </div>
                                )
                            )}
                        </dl>
                    </section>
                ))}
            </div>
            <div className="mt-5 flex justify-end">
                <DialogClose asChild={true}>
                    <QuietButton>Close</QuietButton>
                </DialogClose>
            </div>
        </FormDialog>
    )
}
