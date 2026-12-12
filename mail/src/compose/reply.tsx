import { baseAddress, type ThreadDetail } from '@flaremail/worker/contract'
import Forward from 'lucide-react/icons/forward'
import Reply from 'lucide-react/icons/reply'
import ReplyAll from 'lucide-react/icons/reply-all'
import SquareArrowOutUpRight from 'lucide-react/icons/square-arrow-out-up-right'
import X from 'lucide-react/icons/x'
import type { ReactNode } from 'react'
import { IconButton } from '#ui/button.tsx'
import { ComposerForm } from '@/compose/composer.tsx'
import { openDraft, startAnswer, useReplyStarting } from '@/compose/start.ts'
import { closeComposer, isShown, placeComposer, useComposers } from '@/compose/store.ts'
import { sharedBy } from '@/lib/format.ts'
import { useDrafts } from '@/lib/queries.ts'

const ANSWER_BUTTON =
    'inline-flex h-9 items-center gap-2 rounded-full border border-line-strong px-4 text-sm hover:bg-hover'

function AnswerButton({
    onClick,
    disabled = false,
    children,
}: {
    onClick: () => void
    disabled?: boolean
    children: ReactNode
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className={`${ANSWER_BUTTON} disabled:opacity-60`}
        >
            {children}
        </button>
    )
}

export function ConversationReply({ detail }: { detail: ThreadDetail }) {
    const threadId = detail.thread.id
    const composers = useComposers((state) => state.composers)
    const composer = composers.find(
        (open) => open.place.kind === 'reply' && open.place.threadId === threadId && isShown(open)
    )
    const starting = useReplyStarting(threadId)
    const drafts = useDrafts()
    const last = detail.messages.at(-1)
    if (composer) {
        const forward = composer.content.context.kind === 'forward'
        return (
            <section
                key={composer.id}
                aria-label={forward ? 'Forward' : 'Reply'}
                data-composer={true}
                className="mx-6 mt-4 flex h-[30rem] flex-col overflow-hidden rounded-xl border border-line-strong"
            >
                <div className="flex items-center gap-1 border-line border-b py-1 pr-1 pl-4">
                    <span className="flex-1 text-muted text-sm">
                        {forward ? 'Forward' : 'Reply'}
                    </span>
                    <IconButton
                        label="Open in a window"
                        size="small"
                        onClick={() =>
                            placeComposer(composer.id, { kind: 'window', minimized: false })
                        }
                    >
                        <SquareArrowOutUpRight size={16} />
                    </IconButton>
                    <IconButton
                        label="Save and close"
                        size="small"
                        onClick={() => closeComposer(composer.id)}
                    >
                        <X size={16} />
                    </IconButton>
                </div>
                <ComposerForm composer={composer} />
            </section>
        )
    }
    const saved = (drafts.data ?? []).filter(
        (draft) => draft.threadId === threadId && !composers.some((open) => open.id === draft.id)
    )
    if (!last) return null
    const own = new Set([detail.thread.ownAddress])
    const others = [...last.to, ...last.cc].filter(
        (person) => !own.has(baseAddress(person.address))
    )
    return (
        <div className="flex flex-wrap gap-2 px-6 pt-4 pl-[4.75rem]">
            {saved.map((draft) => (
                <AnswerButton
                    key={draft.id}
                    onClick={() => openDraft(draft.id, { kind: 'reply', threadId })}
                >
                    <span className="font-semibold text-danger">Draft</span>
                    {draft.visibility === 'public' ? (
                        <span className="text-muted">{sharedBy(draft.author)}</span>
                    ) : null}
                    {draft.snippet.trim().split('\n')[0] || 'Open the draft'}
                </AnswerButton>
            ))}
            <AnswerButton
                disabled={starting}
                onClick={() => startAnswer({ detail, message: last, answer: 'reply' })}
            >
                <Reply size={16} />
                Reply
            </AnswerButton>
            {others.length > 1 || (others.length === 1 && last.direction === 'in') ? (
                <AnswerButton
                    disabled={starting}
                    onClick={() => startAnswer({ detail, message: last, answer: 'all' })}
                >
                    <ReplyAll size={16} />
                    Reply all
                </AnswerButton>
            ) : null}
            <AnswerButton
                disabled={starting}
                onClick={() => startAnswer({ detail, message: last, answer: 'forward' })}
            >
                <Forward size={16} />
                Forward
            </AnswerButton>
        </div>
    )
}
