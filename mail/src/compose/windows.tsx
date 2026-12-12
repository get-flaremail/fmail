import Minus from 'lucide-react/icons/minus'
import X from 'lucide-react/icons/x'
import { IconButton } from '#ui/button.tsx'
import { ComposerForm } from '@/compose/composer.tsx'
import {
    type Composer,
    closeComposer,
    isShown,
    placeComposer,
    useComposers,
} from '@/compose/store.ts'

function ComposeWindow({ composer }: { composer: Composer }) {
    const minimized = composer.place.kind === 'window' && composer.place.minimized
    const title = composer.content.subject || 'New message'
    const toggle = () => placeComposer(composer.id, { kind: 'window', minimized: !minimized })
    return (
        <section
            role="dialog"
            aria-modal={false}
            aria-label={title}
            data-composer={true}
            className={`pointer-events-auto flex flex-col overflow-hidden rounded-t-xl bg-surface shadow-float ${minimized ? 'w-72' : 'h-[min(36rem,calc(100vh-5rem))] w-[min(34rem,calc(100vw-2rem))]'}`}
        >
            <header className="flex h-10 shrink-0 items-center gap-1 bg-sunken pr-1 pl-4">
                <button
                    type="button"
                    aria-expanded={!minimized}
                    onClick={toggle}
                    className="min-w-0 flex-1 truncate text-left font-medium text-sm"
                >
                    {title}
                </button>
                <IconButton
                    label={minimized ? 'Restore' : 'Minimize'}
                    size="small"
                    onClick={toggle}
                >
                    <Minus size={16} />
                </IconButton>
                <IconButton
                    label="Save and close"
                    size="small"
                    onClick={() => closeComposer(composer.id)}
                >
                    <X size={16} />
                </IconButton>
            </header>
            {minimized ? null : <ComposerForm composer={composer} />}
        </section>
    )
}

export function ComposeWindows() {
    const composers = useComposers((state) => state.composers)
    const open = composers.filter(
        (composer) => composer.place.kind === 'window' && isShown(composer)
    )
    if (open.length === 0) return null
    return (
        <div className="pointer-events-none fixed right-4 bottom-0 z-30 flex flex-row-reverse items-end gap-3">
            {open.map((composer) => (
                <ComposeWindow key={composer.id} composer={composer} />
            ))}
        </div>
    )
}
