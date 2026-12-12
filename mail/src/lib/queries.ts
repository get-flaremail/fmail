import type { MessageId, Status, ThreadId } from '@flaremail/worker/contract'
import { hashKey, keepPreviousData, QueryCache, QueryClient, useQuery } from '@tanstack/react-query'
import { queryDefaults } from '#ui/lib/query.ts'
import { isSignedOut, mailbox, type ThreadListQuery } from '@/lib/connection.ts'

export const mailKeys = {
    me: ['mail', 'me'],
    health: ['mail', 'health'],
    status: ['mail', 'status'],
    lists: ['mail', 'list'],
    page: (query: ThreadListQuery, cursor: string | null) => ['mail', 'list', query, cursor],
    threads: ['mail', 'thread'],
    thread: (id: ThreadId) => ['mail', 'thread', id],
    body: (id: MessageId) => ['mail', 'body', id],
    original: (id: MessageId) => ['mail', 'original', id],
    labels: ['mail', 'labels'],
    drafts: ['mail', 'drafts'],
    contacts: ['mail', 'contacts'],
    refused: ['mail', 'refused'],
    settings: ['mail', 'settings'],
    mailbox: ['mail', 'mailbox'],
    upgrade: ['mail', 'upgrade'],
    copies: ['mail', 'copies'],
    devices: ['mail', 'devices'],
    people: ['mail', 'people'],
    webhooks: ['mail', 'webhooks'],
} as const

export const queryClient = new QueryClient({
    defaultOptions: queryDefaults,
    queryCache: new QueryCache({
        onError: (error, query) => {
            if (isSignedOut(error) && query.queryHash !== hashKey(mailKeys.me)) {
                queryClient.invalidateQueries({ queryKey: mailKeys.me })
            }
        },
    }),
})

export function useMe() {
    return useQuery({ queryKey: mailKeys.me, queryFn: mailbox.me, staleTime: 5 * 60_000 })
}

async function statusAndChanges() {
    const status = await mailbox.status()
    const before = queryClient.getQueryData<Status>(mailKeys.status)
    if (before && before.changes !== status.changes) {
        queryClient.invalidateQueries({ queryKey: mailKeys.lists })
        queryClient.invalidateQueries({ queryKey: mailKeys.threads })
        queryClient.invalidateQueries({ queryKey: mailKeys.labels })
    }
    if (before && before.draftChanges !== status.draftChanges) {
        queryClient.invalidateQueries({ queryKey: mailKeys.drafts })
    }
    return status
}

export function useStatus() {
    return useQuery({ queryKey: mailKeys.status, queryFn: statusAndChanges })
}

export function useStatusCheck() {
    useQuery({ queryKey: mailKeys.status, queryFn: statusAndChanges, refetchInterval: 60_000 })
}

export function useThreadPage(query: ThreadListQuery, cursor: string | null) {
    return useQuery({
        queryKey: mailKeys.page(query, cursor),
        queryFn: () => mailbox.threads(query, cursor),
        enabled: query.kind !== 'search' || query.text.trim() !== '',
        placeholderData: keepPreviousData,
    })
}

export function useDrafts() {
    return useQuery({ queryKey: mailKeys.drafts, queryFn: mailbox.draftSummaries })
}

export function useContacts() {
    return useQuery({
        queryKey: mailKeys.contacts,
        queryFn: mailbox.contacts,
        staleTime: 5 * 60_000,
    })
}

export function useRefusedRecipients() {
    return useQuery({ queryKey: mailKeys.refused, queryFn: mailbox.refusedRecipients })
}

export function useMailSettings() {
    return useQuery({
        queryKey: mailKeys.settings,
        queryFn: mailbox.settings,
        staleTime: 5 * 60_000,
    })
}

export function useMailboxSettings() {
    return useQuery({ queryKey: mailKeys.mailbox, queryFn: mailbox.mailboxSettings })
}

export function useUpgrade(enabled: boolean) {
    return useQuery({
        queryKey: mailKeys.upgrade,
        queryFn: mailbox.upgrade,
        enabled,
        refetchOnWindowFocus: 'always',
    })
}

export function useCopies() {
    return useQuery({ queryKey: mailKeys.copies, queryFn: mailbox.copies })
}

export function useDevices() {
    return useQuery({ queryKey: mailKeys.devices, queryFn: mailbox.devices })
}

export function usePeople() {
    return useQuery({ queryKey: mailKeys.people, queryFn: mailbox.people })
}

export function useWebhooks() {
    return useQuery({
        queryKey: mailKeys.webhooks,
        queryFn: mailbox.webhooks,
        refetchInterval: 15_000,
    })
}

export function useLabels() {
    return useQuery({ queryKey: mailKeys.labels, queryFn: mailbox.labels, staleTime: 5 * 60_000 })
}

export function useThread(id: ThreadId) {
    return useQuery({ queryKey: mailKeys.thread(id), queryFn: () => mailbox.thread(id) })
}

export function useBody(id: MessageId, enabled: boolean) {
    return useQuery({
        queryKey: mailKeys.body(id),
        queryFn: () => mailbox.body(id),
        enabled,
        staleTime: Number.POSITIVE_INFINITY,
        refetchInterval: (query) => (query.state.data?.kind === 'pending' ? 3000 : false),
    })
}
