import type { DraftSummary } from '@flaremail/worker/contract'
import RotateCw from 'lucide-react/icons/rotate-cw'
import Trash2 from 'lucide-react/icons/trash-2'
import { type ReactNode, useEffect } from 'react'
import { IconButton, QuietButton } from '#ui/button.tsx'
import { showToast } from '#ui/toast.ts'
import { openDraft } from '@/compose/start.ts'
import { useComposers } from '@/compose/store.ts'
import { mailbox, problemOf } from '@/lib/connection.ts'
import { exactDate, listDate, names, sharedBy } from '@/lib/format.ts'
import { mailKeys, queryClient, useDrafts } from '@/lib/queries.ts'

async function discard(draft: DraftSummary) {
    try {
        await mailbox.deleteDraft(draft.id)
        showToast('Draft discarded.')
    } catch (error) {
        showToast(`Could not discard the draft. ${error instanceof Error ? problemOf(error) : ''}`)
    }
    await queryClient.invalidateQueries({ queryKey: mailKeys.drafts })
}

function DraftRow({ draft }: { draft: DraftSummary }) {
    const people = [...draft.to, ...draft.cc, ...draft.bcc]
    const subject = draft.subject || '(no subject)'
    const words = draft.snippet.trim().replaceAll('\n', ' ')
    return (
        <li className="group relative flex h-10 items-center border-line border-b bg-row-read pr-4 max-md:h-auto hover:z-10 hover:shadow-[0_1px_3px_rgb(0_0_0/0.18)]">
            <button
                type="button"
                onClick={() => openDraft(draft.id)}
                className="flex h-full min-w-0 flex-1 items-center pl-6 text-left outline-offset-[-2px] max-md:grid max-md:grid-cols-[1fr_auto] max-md:py-2"
            >
                <span className="w-56 shrink-0 truncate pr-4 max-md:w-auto">
                    <span className="text-danger">Draft</span>
                    {people.length > 0 ? <span className="text-fg"> · {names(people)}</span> : null}
                </span>
                <span className="min-w-0 flex-1 truncate max-md:col-span-2 max-md:row-start-2">
                    {draft.visibility === 'public' ? (
                        <span className="mr-2 rounded bg-hover px-1.5 py-0.5 text-muted text-xs">
                            {sharedBy(draft.author)}
                        </span>
                    ) : null}
                    {subject}
                    {words ? <span className="text-muted"> – {words}</span> : null}
                </span>
                <time
                    dateTime={new Date(draft.updatedAt).toISOString()}
                    title={exactDate(draft.updatedAt)}
                    className="w-24 shrink-0 text-right text-muted text-xs group-focus-within:hidden group-hover:hidden max-md:w-auto max-md:pl-2"
                >
                    {listDate(draft.updatedAt)}
                </time>
            </button>
            <div className="hidden w-24 shrink-0 justify-end group-focus-within:flex group-hover:flex">
                <IconButton label="Discard draft" size="small" onClick={() => discard(draft)}>
                    <Trash2 size={16} />
                </IconButton>
            </div>
        </li>
    )
}

export function DraftsScreen() {
    const drafts = useDrafts()
    const open = useComposers((state) => state.composers)
    useEffect(() => {
        document.title = 'Drafts - FMail'
    }, [])
    const listed = (drafts.data ?? []).filter(
        (draft) =>
            !open.some(
                (composer) =>
                    composer.id === draft.id &&
                    (composer.state.kind === 'sending' || composer.state.kind === 'discarding')
            )
    )
    let body: ReactNode
    if (drafts.isPending) {
        body = <div role="status" aria-label="Loading" className="flex-1" />
    } else if (drafts.isError) {
        body = (
            <div role="alert" className="grid flex-1 place-content-center gap-3 p-8 text-center">
                <p className="text-muted">{problemOf(drafts.error)}</p>
                <QuietButton onClick={() => drafts.refetch()}>Try again</QuietButton>
            </div>
        )
    } else if (listed.length === 0) {
        body = <p className="grid flex-1 place-items-center p-8 text-muted">You have no drafts.</p>
    } else {
        body = (
            <ul aria-label="Drafts" className="min-h-0 flex-1 overflow-y-auto">
                {listed.map((draft) => (
                    <DraftRow key={draft.id} draft={draft} />
                ))}
            </ul>
        )
    }
    return (
        <>
            <div
                role="toolbar"
                aria-label="Actions on the list"
                className="flex h-12 shrink-0 items-center gap-1 border-line border-b px-2"
            >
                <IconButton label="Refresh" onClick={() => drafts.refetch()}>
                    <RotateCw size={18} />
                </IconButton>
            </div>
            {body}
        </>
    )
}
