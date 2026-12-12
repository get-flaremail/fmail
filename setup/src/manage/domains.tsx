import { DASHBOARD } from '@flaremail/worker/setup/cloudflare/permissions'
import type { RecordCheck } from '@flaremail/worker/setup/dns-check'
import {
    type Domain,
    deliverAllMail,
    ExistingRuleError,
    fixSending,
    loadDomain,
    loadRecords,
    type Takeover,
    type Target,
    turnOnReceiving,
} from '@flaremail/worker/setup/domains'
import type { DomainChoice, Mailbox } from '@flaremail/worker/setup/model'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { QuietButton } from '#ui/button.tsx'
import { endpointOf, setup } from '@/lib/host.ts'
import { Actions, Card, OutLink } from '@/setup/parts.tsx'

const ctx = setup.context

function targetText(target: Target) {
    switch (target.kind) {
        case 'app':
            return 'Comes to this mailbox'
        case 'worker':
            return `Goes to the Worker “${target.name}”`
        case 'forward':
            return `Forwarded to ${target.to.join(', ')}`
        case 'drop':
            return 'Dropped'
        case 'off':
            return 'Its rule is off'
        default: {
            const exhaustive: never = target
            return exhaustive
        }
    }
}

const STATE_TEXT: Record<RecordCheck['state'], string> = {
    ok: 'In place',
    missing: 'Missing',
    different: 'Different',
}

function Records({ title, checks }: { title: string; checks: RecordCheck[] }) {
    if (checks.length === 0) return null
    return (
        <div className="flex flex-col gap-1">
            <h4 className="font-medium text-sm">{title}</h4>
            <ul className="flex flex-col gap-1 text-sm">
                {checks.map((check) => (
                    <li
                        key={`${check.record.type} ${check.record.name} ${check.record.content}`}
                        className="flex gap-3"
                    >
                        <span className="w-12 shrink-0 text-muted">{check.record.type}</span>
                        <span className="w-56 shrink-0 truncate max-sm:w-auto max-sm:min-w-0 max-sm:flex-1">
                            {check.record.name}
                        </span>
                        <span
                            className="min-w-0 flex-1 truncate text-muted max-sm:hidden"
                            title={check.record.content}
                        >
                            {check.record.content}
                        </span>
                        <span className={check.state === 'ok' ? 'text-success' : 'text-danger'}>
                            {STATE_TEXT[check.state]}
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    )
}

function Status({ rows }: { rows: [string, string, boolean][] }) {
    return (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
            {rows.map(([name, value, ok]) => (
                <div key={name} className="contents">
                    <dt className="text-muted">{name}</dt>
                    <dd className={ok ? '' : 'text-danger'}>{value}</dd>
                </div>
            ))}
        </dl>
    )
}

function allMailText(domain: Domain) {
    if (domain.catchAll.target.kind !== 'app') return targetText(domain.catchAll.target)
    const copy = domain.copies[`*@${domain.zone.name}`]
    return copy
        ? `Comes to this mailbox, and mail for other addresses also goes to ${copy}`
        : 'Comes to this mailbox'
}

function OwnRules({ mailbox, domain }: { mailbox: Mailbox; domain: Domain }) {
    const elsewhere = domain.addresses.filter((item) => item.target.kind !== 'app')
    if (elsewhere.length === 0) return null
    return (
        <div className="flex flex-col gap-1">
            <h4 className="font-medium text-sm">Addresses with a rule of their own</h4>
            <p className="text-muted text-sm">
                Their mail does not come to this mailbox. Change their rules in the dashboard.
            </p>
            <ul className="flex flex-col gap-1 text-sm">
                {elsewhere.map((item) => (
                    <li key={item.id} className="flex flex-wrap gap-x-3">
                        <span className="min-w-0 flex-1 truncate">{item.address}</span>
                        <span className="text-muted">{targetText(item.target)}</span>
                    </li>
                ))}
            </ul>
            <Actions>
                <OutLink
                    look="quiet"
                    href={DASHBOARD.emailRouting(mailbox.accountId, domain.zone.name)}
                >
                    Open Email Routing
                </OutLink>
            </Actions>
        </div>
    )
}

type Fix = (work: () => Promise<unknown>) => void

function DomainRecords({ domain, fix, busy }: { domain: Domain; fix: Fix; busy: boolean }) {
    const records = useQuery({
        queryKey: ['domain', domain.zone.id, 'records'],
        queryFn: () => loadRecords(ctx, domain),
        staleTime: 0,
    })
    if (records.isPending) return <div role="status" aria-label="Loading" className="h-16" />
    if (records.isError) {
        return (
            <p role="alert" className="text-danger">
                {records.error.message}
            </p>
        )
    }
    const { receiving, sending } = records.data
    const missing = domain.sending !== null && sending.some((check) => check.state === 'missing')
    return (
        <>
            <Records title="Receiving records" checks={receiving} />
            <Records title="Sending records" checks={sending} />
            {missing ? (
                <Actions>
                    <QuietButton
                        disabled={busy}
                        onClick={() => fix(() => fixSending(ctx, domain, sending))}
                    >
                        Add the missing records
                    </QuietButton>
                </Actions>
            ) : null}
        </>
    )
}

function DomainStatus({ mailbox, choice }: { mailbox: Mailbox; choice: DomainChoice }) {
    const queryClient = useQueryClient()
    const key = ['domain', choice.zoneId]
    const domain = useQuery({
        queryKey: key,
        queryFn: () => loadDomain(ctx, mailbox, endpointOf(mailbox), choice),
        staleTime: 0,
    })
    const [records, setRecords] = useState(false)
    const [asking, setAsking] = useState<ExistingRuleError | null>(null)
    const fix = useMutation({
        mutationFn: (work: () => Promise<unknown>) => work(),
        onSuccess: () => setAsking(null),
        onError: (error) => {
            if (error instanceof ExistingRuleError) setAsking(error)
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
    })
    if (domain.isPending) return <div role="status" aria-label="Loading" className="h-24" />
    if (domain.isError) {
        return (
            <p role="alert" className="text-danger">
                {domain.error.message}
            </p>
        )
    }
    const current = domain.data
    const allMailOk = current.catchAll.target.kind === 'app'
    const sendingOk = current.sending?.enabled === true
    const deliverAll = (takeover: Takeover | null) =>
        fix.mutate(() =>
            deliverAllMail(ctx, mailbox, endpointOf(mailbox), { domain: current, takeover })
        )
    const [forwardTo] =
        asking?.target.kind === 'forward' && asking.target.to.length === 1 ? asking.target.to : []
    return (
        <section aria-label={current.zone.name} className="flex flex-col gap-4">
            <h3 className="font-medium">{current.zone.name}</h3>
            <Status
                rows={[
                    ['Receiving', current.receiving ? 'On' : 'Needs a fix', current.receiving],
                    ['All mail', allMailText(current), allMailOk],
                    [
                        'Sending',
                        sendingOk ? 'On' : current.sending ? 'Needs its DNS records' : 'Off',
                        sendingOk,
                    ],
                ]}
            />
            <OwnRules mailbox={mailbox} domain={current} />
            {asking ? (
                <div
                    role="alert"
                    className="flex flex-col gap-2 rounded-lg bg-warning-soft px-3 py-2"
                >
                    <p>
                        {asking.message} {targetText(asking.target)}.
                    </p>
                    <Actions>
                        <QuietButton onClick={() => deliverAll({ kind: 'app' })}>
                            Deliver it here
                        </QuietButton>
                        {forwardTo ? (
                            <QuietButton
                                multiline={true}
                                onClick={() => deliverAll({ kind: 'appAndForward', to: forwardTo })}
                            >
                                Deliver it here, and keep forwarding mail for other addresses to{' '}
                                {forwardTo}
                            </QuietButton>
                        ) : null}
                        <QuietButton onClick={() => setAsking(null)}>Leave it</QuietButton>
                    </Actions>
                </div>
            ) : null}
            {fix.error && !(fix.error instanceof ExistingRuleError) ? (
                <p role="alert" className="text-danger">
                    {fix.error.message}
                </p>
            ) : null}
            <Actions>
                {current.receiving ? null : (
                    <QuietButton
                        disabled={fix.isPending}
                        onClick={() => fix.mutate(() => turnOnReceiving(ctx, current.zone))}
                    >
                        Fix receiving
                    </QuietButton>
                )}
                {allMailOk ? null : (
                    <QuietButton disabled={fix.isPending} onClick={() => deliverAll(null)}>
                        Deliver all mail here
                    </QuietButton>
                )}
                {current.sending ? null : (
                    <QuietButton
                        disabled={fix.isPending}
                        onClick={() => fix.mutate(() => fixSending(ctx, current, []))}
                    >
                        Turn sending on
                    </QuietButton>
                )}
                <QuietButton aria-expanded={records} onClick={() => setRecords(!records)}>
                    {records ? 'Hide the DNS records' : 'Check the DNS records'}
                </QuietButton>
            </Actions>
            {records ? (
                <DomainRecords domain={current} fix={fix.mutate} busy={fix.isPending} />
            ) : null}
        </section>
    )
}

export function DomainSection({ mailbox }: { mailbox: Mailbox }) {
    return (
        <Card title="Domain" anchor="domain">
            {mailbox.domains.map((choice) => (
                <DomainStatus key={choice.zoneId} mailbox={mailbox} choice={choice} />
            ))}
        </Card>
    )
}
