import * as api from '@flaremail/worker/setup/cloudflare/api'
import { isCloudflareError } from '@flaremail/worker/setup/cloudflare/request'
import type { Mailbox } from '@flaremail/worker/setup/model'
import { FREE, nextReset } from '@flaremail/worker/setup/usage'
import { useQuery } from '@tanstack/react-query'
import { setup } from '@/lib/host.ts'
import { useSendingLimits } from '@/manage/sending-limits.ts'
import { Card } from '@/setup/parts.tsx'

const ctx = setup.context

const number = new Intl.NumberFormat()

function bytes(value: number) {
    if (value >= 1e9) return `${(value / 1e9).toFixed(1)} GB`
    if (value >= 1e6) return `${(value / 1e6).toFixed(1)} MB`
    return `${Math.round(value / 1e3)} kB`
}

export function UsageSection({ mailbox }: { mailbox: Mailbox }) {
    const usage = useQuery({
        queryKey: ['usage', mailbox.accountId],
        queryFn: () => api.getAccountUsage(ctx.cf, mailbox.accountId, new Date()),
        retry: false,
    })
    const plan = useQuery({
        queryKey: ['plan', mailbox.accountId],
        queryFn: () => api.getWorkersPlan(ctx.cf, mailbox.accountId),
    })
    const limits = useSendingLimits(mailbox)
    const paid = plan.data === 'paid'
    const reset = nextReset(new Date()).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
    })
    const rows = usage.data
        ? [
              [
                  'Worker requests today',
                  number.format(usage.data.workerRequests),
                  paid ? null : number.format(FREE.workerRequests),
              ],
              [
                  'Rows written today',
                  number.format(usage.data.rowsWritten),
                  paid ? null : number.format(FREE.rowsWritten),
              ],
              [
                  'Rows read today',
                  number.format(usage.data.rowsRead),
                  paid ? null : number.format(FREE.rowsRead),
              ],
              ['Mail files in R2', bytes(usage.data.r2Bytes), bytes(FREE.r2Bytes)],
              ['Mailbox database', bytes(usage.data.dbBytes), paid ? null : bytes(FREE.dbBytes)],
          ]
        : []
    const sent = limits.data?.usage?.sent
    const quota = limits.data?.quota
    return (
        <Card title="Usage">
            <p>
                For the whole account, as Cloudflare reports it.{' '}
                {paid
                    ? 'The account has Workers Paid.'
                    : `It is on the free plan, whose daily counts start again at ${reset}.`}
            </p>
            {usage.isError ? (
                <p role="alert" className="text-danger">
                    {isCloudflareError(usage.error) && usage.error.isPermissionError
                        ? 'The token needs the “Account Analytics Read” permission to show usage.'
                        : usage.error.message}
                </p>
            ) : null}
            <dl className="grid grid-cols-[1fr_auto_auto] gap-x-6 gap-y-1 text-sm">
                {rows.map(([name, value, limit]) => (
                    <div key={name} className="contents">
                        <dt className="text-muted">{name}</dt>
                        <dd className="text-right">{value}</dd>
                        <dd className="text-right text-muted">{limit ? `of ${limit}` : ''}</dd>
                    </div>
                ))}
                {sent === undefined ? null : (
                    <div className="contents">
                        <dt className="text-muted">Mail sent today</dt>
                        <dd className="text-right">{number.format(sent)}</dd>
                        <dd className="text-right text-muted">
                            {quota ? `of ${number.format(quota.value)}` : ''}
                        </dd>
                    </div>
                )}
            </dl>
        </Card>
    )
}
