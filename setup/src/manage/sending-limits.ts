import * as api from '@flaremail/worker/setup/cloudflare/api'
import type { Mailbox } from '@flaremail/worker/setup/model'
import { useQuery } from '@tanstack/react-query'
import { setup } from '@/lib/host.ts'

export function useSendingLimits(mailbox: Mailbox) {
    return useQuery({
        queryKey: ['sending-limits', mailbox.accountId],
        queryFn: () => api.getSendingLimits(setup.context.cf, mailbox.accountId),
    })
}
