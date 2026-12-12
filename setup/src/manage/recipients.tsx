import * as api from '@flaremail/worker/setup/cloudflare/api'
import { addDestination, removeDestination } from '@flaremail/worker/setup/domains'
import type { Mailbox } from '@flaremail/worker/setup/model'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type Ref, useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { currentChoices, endpointOf, setup } from '@/lib/host.ts'
import { useSendingLimits } from '@/manage/sending-limits.ts'
import { Card } from '@/setup/parts.tsx'

const ctx = setup.context

interface Props {
    mailbox: Mailbox
    address: string
    ref?: Ref<HTMLElement>
}

export function RecipientsSection(props: Props) {
    const limits = useSendingLimits(props.mailbox)
    const copies = useQuery({
        queryKey: ['copies', props.mailbox.url],
        queryFn: () => ctx.mail.copies(endpointOf(props.mailbox)),
    })
    const verifiedOnly = limits.isError || limits.data?.recipient_mode === 'verified_only'
    const copiedTo = [...new Set((copies.data ?? []).map((copy) => copy.to))]
    return verifiedOnly || props.address || copiedTo.length > 0 ? (
        <Recipients {...props} copiedTo={copiedTo} />
    ) : null
}

function Recipients({ mailbox, address, ref, copiedTo }: Props & { copiedTo: readonly string[] }) {
    const [email, setEmail] = useState(address)
    const fieldId = useId()
    const queryClient = useQueryClient()
    const key = ['destinations', mailbox.accountId]
    const destinations = useQuery({
        queryKey: key,
        queryFn: () => api.listDestinations(ctx.cf, mailbox.accountId),
        staleTime: 0,
    })
    const refresh = () => queryClient.invalidateQueries({ queryKey: key })
    const add = useMutation({
        mutationFn: (address: string) =>
            addDestination(ctx, {
                accountId: mailbox.accountId,
                email: address,
                ownDomains: currentChoices().domains.map((domain) => domain.name),
            }),
        onSuccess: (_, address) => {
            if (address === email) setEmail('')
            refresh()
        },
    })
    const known = new Set((destinations.data ?? []).map((item) => item.email.toLowerCase()))
    const unknown = destinations.data ? copiedTo.filter((to) => !known.has(to)) : []
    const remove = useMutation({
        mutationFn: (id: string) => removeDestination(ctx, mailbox.accountId, id),
        onSettled: refresh,
    })
    return (
        <Card title="Recipients" anchor="recipients" ref={ref}>
            <p>
                Cloudflare forwards a copy of the mail only to a verified address, and on its free
                plan, the mailbox can send only to verified addresses. Cloudflare mails each new
                address a link, and the address counts once someone opens it.
            </p>
            {unknown.length > 0 ? (
                <div className="flex flex-col gap-2">
                    <p>A copy of the mail goes to these addresses, which are not verified yet.</p>
                    <ul aria-label="Copies to verify" className="flex flex-col gap-2">
                        {unknown.map((to) => (
                            <li key={to} className="flex items-center gap-3">
                                <span className="min-w-0 flex-1 truncate">{to}</span>
                                <PrimaryButton
                                    className="h-8 px-3"
                                    disabled={add.isPending}
                                    onClick={() => add.mutate(to)}
                                >
                                    Send the link
                                </PrimaryButton>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                    event.preventDefault()
                    add.mutate(email)
                }}
            >
                <div className="flex flex-col gap-1">
                    <label htmlFor={fieldId} className="font-medium text-sm">
                        Address to verify
                    </label>
                    <input
                        id={fieldId}
                        type="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        className="h-10 w-72 rounded-lg border border-line-strong bg-surface px-3"
                    />
                </div>
                <PrimaryButton type="submit" disabled={!email.trim() || add.isPending}>
                    {add.isPending ? 'Adding…' : 'Add'}
                </PrimaryButton>
            </form>
            {add.isError ? (
                <p role="alert" className="text-danger">
                    {add.error.message}
                </p>
            ) : null}
            {remove.isError ? (
                <p role="alert" className="text-danger">
                    {remove.error.message}
                </p>
            ) : null}
            <ul aria-label="Verified addresses" className="flex flex-col gap-2">
                {(destinations.data ?? []).map((destination) => (
                    <li key={destination.id} className="flex items-center gap-3">
                        <span className="min-w-0 flex-1 truncate">{destination.email}</span>
                        <span
                            className={`text-sm ${destination.verified ? 'text-success' : 'text-muted'}`}
                        >
                            {destination.verified ? 'Verified' : 'Waiting for its link'}
                        </span>
                        <QuietButton
                            className="h-8 px-3"
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(destination.id)}
                        >
                            Remove
                        </QuietButton>
                    </li>
                ))}
            </ul>
        </Card>
    )
}
