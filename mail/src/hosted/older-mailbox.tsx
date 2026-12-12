import { WORKER_VERSION } from '@flaremail/worker/contract'
import { useQuery } from '@tanstack/react-query'
import Info from 'lucide-react/icons/info'
import { mailbox } from '@/lib/connection.ts'
import { mailKeys } from '@/lib/queries.ts'

const SETUP = `${import.meta.env.SETUP_URL}/`

export function OlderMailbox() {
    const health = useQuery({
        queryKey: mailKeys.health,
        queryFn: () => mailbox.health(),
        staleTime: Number.POSITIVE_INFINITY,
    })
    if (!health.data || health.data.version >= WORKER_VERSION) return null
    return (
        <div
            role="status"
            className="flex shrink-0 items-start gap-3 border-line border-b bg-warning-soft px-4 py-2.5 text-sm"
        >
            <Info size={16} className="mt-0.5 shrink-0 text-warning" />
            <p>
                This mailbox runs an older version of FMail, so some things may not work here. Its
                owner can upgrade it in{' '}
                <a href={SETUP} className="text-accent hover:underline">
                    setup
                </a>
                .
            </p>
        </div>
    )
}
