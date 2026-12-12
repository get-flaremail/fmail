import type { AccountId, ZoneId } from '@flaremail/worker/setup/cloudflare/api'
import { DASHBOARD } from '@flaremail/worker/setup/cloudflare/permissions'
import type { ZoneOption } from '@flaremail/worker/setup/model'
import { useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { choose, runSetup } from '@/lib/host.ts'
import { Actions, Card } from '@/setup/parts.tsx'

function unavailableReason(option: ZoneOption) {
    switch (option.kind) {
        case 'ready':
            return null
        case 'pending':
            return 'Cloudflare is waiting for its nameservers to change.'
        case 'notFullDns':
            return 'It uses another DNS provider, and Email Routing needs Cloudflare DNS.'
        case 'notCovered':
            return 'Your token cannot manage this domain. Add it to the token to use it.'
        case 'otherProvider':
            return `Its mail goes to ${option.provider}. Remove its MX records in the dashboard to use it here.`
        default: {
            const exhaustive: never = option
            return exhaustive
        }
    }
}

const CONTROL = 'size-4 shrink-0 accent-[var(--primary)]'
const OPTION = 'flex items-center gap-3 rounded-xl bg-sunken px-4 py-3 hover:bg-hover'

function Zone({
    option,
    accountId,
    chosen,
    pick,
}: {
    option: ZoneOption
    accountId: AccountId
    chosen: boolean
    pick: () => void
}) {
    const reason = unavailableReason(option)
    const { zone } = option
    if (reason) {
        return (
            <li className="flex flex-col gap-1 rounded-xl bg-sunken px-4 py-3">
                <div className="flex items-center gap-3">
                    <span className="flex-1 text-muted">{zone.name}</span>
                    <a
                        href={DASHBOARD.domain(accountId, zone.name)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent text-sm hover:underline"
                    >
                        Open
                    </a>
                </div>
                <p className="text-muted text-sm">{reason}</p>
            </li>
        )
    }
    return (
        <li>
            <label className={`${OPTION} font-medium`}>
                <input
                    type="radio"
                    name="domain"
                    checked={chosen}
                    onChange={pick}
                    className={CONTROL}
                />
                {zone.name}
            </label>
        </li>
    )
}

function SendingChoice({
    sending,
    setSending,
}: {
    sending: boolean
    setSending: (sending: boolean) => void
}) {
    const options = [
        { value: true, label: 'Send and receive' },
        { value: false, label: 'Receive only' },
    ]
    return (
        <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-medium">Mail from the domain</legend>
            {options.map((option) => (
                <label key={option.label} className={OPTION}>
                    <input
                        type="radio"
                        name="sending"
                        checked={sending === option.value}
                        onChange={() => setSending(option.value)}
                        className={CONTROL}
                    />
                    {option.label}
                </label>
            ))}
            <p className="text-muted text-sm">You can turn sending on later, under Domain.</p>
        </fieldset>
    )
}

export function DomainPicker({ accountId, zones }: { accountId: AccountId; zones: ZoneOption[] }) {
    const ready = zones.filter((option) => option.kind === 'ready')
    const [picked, setPicked] = useState<ZoneId | null>(null)
    const chosenId = picked ?? (ready.length === 1 ? (ready[0]?.zone.id ?? null) : null)
    const [sending, setSending] = useState(true)
    const chosen = ready.find((option) => option.zone.id === chosenId)

    return (
        <Card title="Choose the domain">
            <p>
                Mail for every address at the domain comes to your mailbox. You choose its addresses
                in the mail app.
            </p>
            <ul className="flex flex-col gap-2">
                {zones.map((option) => (
                    <Zone
                        key={option.zone.id}
                        option={option}
                        accountId={accountId}
                        chosen={option.zone.id === chosenId}
                        pick={() => setPicked(option.zone.id)}
                    />
                ))}
            </ul>
            <SendingChoice sending={sending} setSending={setSending} />
            <p>
                You open your mailbox at its address on workers.dev. You can also open it at
                inbox.flaremail.app, which keeps your accounts in your browser.
            </p>
            <Actions>
                <PrimaryButton
                    disabled={!chosen}
                    onClick={() => {
                        if (!chosen) return
                        choose({
                            domains: [{ zoneId: chosen.zone.id, name: chosen.zone.name }],
                            sending,
                            catchAll: null,
                        })
                    }}
                >
                    Continue
                </PrimaryButton>
                <QuietButton onClick={runSetup}>Check the domains again</QuietButton>
            </Actions>
        </Card>
    )
}
