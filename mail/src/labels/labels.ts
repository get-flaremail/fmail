import type { Label, LabelId, LabelPatch, ThreadPage } from '@flaremail/worker/contract'
import { useMutation } from '@tanstack/react-query'
import { showToast } from '#ui/toast.ts'
import { mailbox, problemOf } from '@/lib/connection.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function withLabel(labels: readonly Label[] | undefined, label: Label) {
    if (!labels) return labels
    return [...labels.filter((other) => other.id !== label.id), label].toSorted((a, b) =>
        byName.compare(a.name, b.name)
    )
}

function refresh() {
    return Promise.all([
        queryClient.invalidateQueries({ queryKey: mailKeys.labels }),
        queryClient.invalidateQueries({ queryKey: mailKeys.status }),
    ])
}

export function useCreateLabel() {
    return useMutation({
        mutationFn: mailbox.createLabel,
        onSuccess: (label) =>
            queryClient.setQueryData<readonly Label[]>(mailKeys.labels, (labels) =>
                withLabel(labels, label)
            ),
        onSettled: refresh,
    })
}

export function useEditLabel() {
    return useMutation({
        mutationFn: ({ id, patch }: { id: LabelId; patch: LabelPatch }) =>
            mailbox.updateLabel(id, patch),
        onSuccess: (label) =>
            queryClient.setQueryData<readonly Label[]>(mailKeys.labels, (labels) =>
                withLabel(labels, label)
            ),
        onSettled: refresh,
    })
}

export function useDeleteLabel() {
    return useMutation({
        mutationFn: (label: Label) => mailbox.deleteLabel(label.id),
        onSuccess: (_, label) => {
            queryClient.setQueryData<readonly Label[]>(mailKeys.labels, (labels) =>
                labels?.filter((other) => other.id !== label.id)
            )
            queryClient.setQueriesData<ThreadPage>({ queryKey: mailKeys.lists }, (page) =>
                page
                    ? {
                          ...page,
                          threads: page.threads.map((thread) => ({
                              ...thread,
                              labels: thread.labels.filter((id) => id !== label.id),
                          })),
                      }
                    : page
            )
            showToast(`The label “${label.name}” is deleted.`)
        },
        onError: (error, label) =>
            showToast(`Could not delete the label “${label.name}”. ${problemOf(error)}`),
        onSettled: refresh,
    })
}
