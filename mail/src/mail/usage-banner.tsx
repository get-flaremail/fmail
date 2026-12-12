import { usageAlert, usageText } from '@flaremail/worker/setup/usage'
import { Link } from '@tanstack/react-router'
import TriangleAlert from 'lucide-react/icons/triangle-alert'
import { MailError } from '@/lib/connection.ts'
import { useStatus } from '@/lib/queries.ts'

export function UsageBanner() {
    const status = useStatus()
    const alert = usageAlert({
        workerLimit: status.error instanceof MailError && status.error.code === 'worker_limit',
        account: undefined,
        mailbox: status.data?.storage,
        plan: undefined,
    })
    if (!alert) return null
    const { level, title, text, freeUp } = usageText(alert, new Date())
    return (
        <div
            role="status"
            className={`flex shrink-0 items-start gap-3 border-line border-b px-4 py-2.5 text-sm ${level === 'full' ? 'bg-danger-soft' : 'bg-warning-soft'}`}
        >
            <TriangleAlert
                size={16}
                className={`mt-0.5 shrink-0 ${level === 'full' ? 'text-danger' : 'text-warning'}`}
            />
            <p className="min-w-0 flex-1">
                <span className="font-semibold">{title}.</span> {text}
            </p>
            {freeUp ? (
                <Link
                    to="/$view"
                    params={{ view: 'trash' }}
                    className="shrink-0 font-semibold text-accent hover:underline"
                >
                    Open the trash
                </Link>
            ) : null}
        </div>
    )
}
