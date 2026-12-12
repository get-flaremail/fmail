import type { Label, LabelId, ThreadSummary } from '@flaremail/worker/contract'
import X from 'lucide-react/icons/x'
import { LABEL_STYLES } from '@/labels/colors.ts'
import { useLabels } from '@/lib/queries.ts'
import { useLabelActions } from '@/mail/actions.ts'

export function LabelTags({
    ids,
    labels,
    except,
}: {
    ids: readonly LabelId[]
    labels: readonly Label[]
    except: LabelId | null
}) {
    if (ids.length === 0) return null
    return labels
        .filter((label) => label.id !== except && ids.includes(label.id))
        .map((label) => (
            <span
                key={label.id}
                className={`mr-1.5 inline-block max-w-32 truncate rounded px-1.5 align-[-4px] font-normal text-[11px] leading-[18px] ${LABEL_STYLES[label.color].tag}`}
            >
                {label.name}
            </span>
        ))
}

export function ConversationLabels({ thread }: { thread: ThreadSummary }) {
    const labels = useLabels()
    const labelAction = useLabelActions()
    return (labels.data ?? [])
        .filter((label) => thread.labels.includes(label.id))
        .map((label) => (
            <span
                key={label.id}
                className={`inline-flex h-6 items-center gap-0.5 rounded pr-0.5 pl-2 text-xs ${LABEL_STYLES[label.color].tag}`}
            >
                {label.name}
                <button
                    type="button"
                    aria-label={`Remove the label ${label.name}`}
                    title={`Remove the label ${label.name}`}
                    onClick={() => labelAction({ threads: [thread], action: 'unlabel', label })}
                    className="grid size-5 place-items-center rounded hover:bg-hover"
                >
                    <X size={12} />
                </button>
            </span>
        ))
}
