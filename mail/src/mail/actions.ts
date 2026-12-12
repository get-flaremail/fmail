import type {
    Label,
    LabelAction,
    Mailbox,
    ThreadAction,
    ThreadActionRequest,
    ThreadDetail,
    ThreadPage,
    ThreadSummary,
} from '@flaremail/worker/contract'
import { useMutation } from '@tanstack/react-query'
import { showToast } from '#ui/toast.ts'
import {
    mailbox,
    problemOf,
    type ThreadListQuery,
    threadListQuerySchema,
} from '@/lib/connection.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'

function afterAction(thread: ThreadSummary, request: ThreadActionRequest): ThreadSummary | null {
    switch (request.action) {
        case 'inbox':
        case 'archive':
        case 'trash':
            return { ...thread, mailbox: request.action }
        case 'delete':
            return null
        case 'read':
            return { ...thread, unreadCount: 0 }
        case 'unread':
            return { ...thread, unreadCount: Math.max(thread.unreadCount, 1) }
        case 'star':
        case 'unstar':
            return { ...thread, starred: request.action === 'star' }
        case 'label':
            return thread.labels.includes(request.label)
                ? thread
                : { ...thread, labels: [...thread.labels, request.label] }
        case 'unlabel':
            return { ...thread, labels: thread.labels.filter((label) => label !== request.label) }
        default: {
            const exhaustive: never = request
            return exhaustive
        }
    }
}

function belongsTo(query: ThreadListQuery, thread: ThreadSummary) {
    switch (query.kind) {
        case 'search':
            return true
        case 'label':
            return thread.labels.includes(query.label) && thread.mailbox !== 'trash'
        case 'view':
            switch (query.view) {
                case 'inbox':
                case 'archive':
                case 'trash':
                    return thread.mailbox === query.view
                case 'other':
                    return thread.mailbox === 'inbox'
                case 'starred':
                    return thread.starred && thread.mailbox !== 'trash'
                case 'sent':
                    return thread.mailbox !== 'trash'
                default: {
                    const exhaustive: never = query.view
                    return exhaustive
                }
            }
        default: {
            const exhaustive: never = query
            return exhaustive
        }
    }
}

type Snapshot = [readonly unknown[], unknown][]

function cacheNow(): Snapshot {
    return [
        ...queryClient.getQueriesData({ queryKey: mailKeys.lists }),
        ...queryClient.getQueriesData({ queryKey: mailKeys.threads }),
    ]
}

function restore(snapshot: Snapshot) {
    for (const [key, data] of snapshot) queryClient.setQueryData(key, data)
}

function applyToCache(request: ThreadActionRequest) {
    const changed = new Set<string>(request.ids)
    for (const [key] of queryClient.getQueriesData<ThreadPage>({ queryKey: mailKeys.lists })) {
        const list = threadListQuerySchema.safeParse(key[2])
        if (!list.success) continue
        const query = list.data
        queryClient.setQueryData<ThreadPage>(
            key,
            (page) =>
                page && {
                    ...page,
                    threads: page.threads.flatMap((thread) => {
                        if (!changed.has(thread.id)) return [thread]
                        const next = afterAction(thread, request)
                        return next && belongsTo(query, next) ? [next] : []
                    }),
                }
        )
    }
    queryClient.setQueriesData<ThreadDetail>({ queryKey: mailKeys.threads }, (detail) => {
        if (!detail || !changed.has(detail.thread.id)) return detail
        const next = afterAction(detail.thread, request)
        return next ? { ...detail, thread: next } : detail
    })
}

const FAILED: Record<ThreadActionRequest['action'], string> = {
    inbox: 'Could not move to the inbox',
    archive: 'Could not archive',
    trash: 'Could not move to the trash',
    delete: 'Could not delete',
    read: 'Could not mark as read',
    unread: 'Could not mark as unread',
    star: 'Could not add the star',
    unstar: 'Could not remove the star',
    label: 'Could not add the label',
    unlabel: 'Could not remove the label',
}

function useThreadAction() {
    return useMutation({
        scope: { id: 'thread-actions' },
        mutationFn: mailbox.act,
        onMutate: async (request: ThreadActionRequest) => {
            await queryClient.cancelQueries({
                predicate: (query) =>
                    query.state.data !== undefined &&
                    (query.queryKey[1] === mailKeys.lists[1] ||
                        query.queryKey[1] === mailKeys.threads[1]),
            })
            const snapshot = cacheNow()
            applyToCache(request)
            return snapshot
        },
        onError: (error, request, snapshot) => {
            if (snapshot) restore(snapshot)
            showToast(`${FAILED[request.action]}. ${problemOf(error)}`)
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: mailKeys.status }),
    })
}

const MOVED: Partial<Record<ThreadAction, string>> = {
    inbox: 'moved to the inbox',
    archive: 'archived',
    trash: 'moved to the trash',
}

function counted(count: number) {
    return count === 1 ? 'Conversation' : `${count} conversations`
}

export function useThreadActions() {
    const { mutate } = useThreadAction()
    return (threads: readonly ThreadSummary[], action: ThreadAction) => {
        if (threads.length === 0) return
        const before = cacheNow()
        mutate({ ids: threads.map((thread) => thread.id), action })
        const moved = MOVED[action]
        if (!moved) return
        showToast(`${counted(threads.length)} ${moved}.`, {
            label: 'Undo',
            run: () => {
                restore(before)
                const places = Map.groupBy(threads, (thread): Mailbox => thread.mailbox)
                for (const [place, back] of places) {
                    mutate({ ids: back.map((thread) => thread.id), action: place })
                }
            },
        })
    }
}

export function useLabelActions() {
    const { mutate } = useThreadAction()
    return ({
        threads,
        action,
        label,
    }: {
        threads: readonly ThreadSummary[]
        action: LabelAction
        label: Label
    }) => {
        const changing = threads.filter(
            (thread) => thread.labels.includes(label.id) === (action === 'unlabel')
        )
        if (changing.length === 0) return
        const ids = changing.map((thread) => thread.id)
        const before = cacheNow()
        mutate({ ids, action, label: label.id })
        const done = action === 'label' ? 'added to' : 'removed from'
        showToast(`${counted(changing.length)} ${done} “${label.name}”.`, {
            label: 'Undo',
            run: () => {
                restore(before)
                mutate({ ids, action: action === 'label' ? 'unlabel' : 'label', label: label.id })
            },
        })
    }
}

export function useEmptyTrash() {
    return useMutation({
        mutationFn: mailbox.emptyTrash,
        onSuccess: ({ threads }) => {
            showToast(
                threads === 1 ? '1 conversation deleted.' : `${threads} conversations deleted.`
            )
        },
        onError: (error) => showToast(`Could not empty the trash. ${problemOf(error)}`),
        onSettled: () =>
            Promise.all([
                queryClient.invalidateQueries({ queryKey: mailKeys.lists }),
                queryClient.invalidateQueries({ queryKey: mailKeys.status }),
            ]),
    })
}
