import type { Me, Webhook, WebhookDelivery } from '@flaremail/worker/contract'
import { useMutation } from '@tanstack/react-query'
import Copy from 'lucide-react/icons/copy'
import Plus from 'lucide-react/icons/plus'
import { type ReactNode, useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { ConfirmDialog, DialogClose, FormDialog } from '#ui/dialog.tsx'
import { ReadOnlyField } from '#ui/read-only-field.tsx'
import { showToast } from '#ui/toast.ts'
import { mailbox, problemOf } from '@/lib/connection.ts'
import { exactDate, listDate } from '@/lib/format.ts'
import { mailKeys, queryClient, useWebhooks } from '@/lib/queries.ts'
import { copyToClipboard } from '@/settings/clipboard.ts'
import { SettingsPart } from '@/settings/parts.tsx'
import { FIELD, FIELD_LABEL } from '@/settings/styles.ts'

const HOW_TO_CHECK =
    'https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md#verifying-webhook-authenticity'

type Editing = { kind: 'new' } | { kind: 'existing'; webhook: Webhook }

function refresh() {
    return queryClient.invalidateQueries({ queryKey: mailKeys.webhooks })
}

function replace(changed: Webhook) {
    queryClient.setQueryData<Webhook[]>(mailKeys.webhooks, (list) =>
        list?.map((webhook) => (webhook.id === changed.id ? changed : webhook))
    )
}

function resultOf(delivery: WebhookDelivery) {
    const answer = [delivery.lastStatus, delivery.lastAnswer].filter(Boolean).join(' ')
    switch (delivery.state) {
        case 'delivered':
            return `Delivered · ${delivery.lastStatus}`
        case 'failed':
            return `Failed · ${answer}`
        case 'pending':
            return delivery.attempts === 0 || delivery.nextAttemptAt === null
                ? 'Sending…'
                : `Try ${delivery.attempts + 1} at ${listDate(delivery.nextAttemptAt)} · ${answer}`
        default: {
            const exhaustive: never = delivery.state
            return exhaustive
        }
    }
}

const TYPES: Record<WebhookDelivery['type'], string> = {
    'message.received': 'New mail',
    'webhook.test': 'Test',
}

function Deliveries({ deliveries }: { deliveries: readonly WebhookDelivery[] }) {
    if (deliveries.length === 0) return <p className="text-muted text-sm">No deliveries yet.</p>
    return (
        <ol aria-label="Deliveries" className="divide-y divide-line text-sm">
            {deliveries.map((delivery) => (
                <li key={delivery.id} className="flex gap-4 py-2">
                    <time
                        dateTime={new Date(delivery.createdAt).toISOString()}
                        title={exactDate(delivery.createdAt)}
                        className="w-20 shrink-0 text-muted"
                    >
                        {listDate(delivery.createdAt)}
                    </time>
                    <span className="w-20 shrink-0">{TYPES[delivery.type]}</span>
                    <span
                        title={delivery.lastAnswer ?? undefined}
                        className={`min-w-0 flex-1 truncate ${delivery.state === 'failed' ? 'text-danger' : ''}`}
                    >
                        {resultOf(delivery)}
                    </span>
                </li>
            ))}
        </ol>
    )
}

function WebhookForm({
    editing,
    mailboxAddresses,
    close,
}: {
    editing: Editing
    mailboxAddresses: readonly string[]
    close: () => void
}) {
    const current = editing.kind === 'existing' ? editing.webhook : null
    const [url, setUrl] = useState(current?.url ?? 'https://')
    const [addresses, setAddresses] = useState<readonly string[]>(current?.addresses ?? [])
    const [includeText, setIncludeText] = useState(current?.includeText ?? false)
    const urlId = useId()
    const save = useMutation({
        mutationFn: () => {
            const input = { url: url.trim(), addresses: [...addresses], includeText }
            return current ? mailbox.changeWebhook(current.id, input) : mailbox.addWebhook(input)
        },
        onSuccess: () => {
            refresh()
            close()
        },
    })
    return (
        <form
            className="mt-4 flex flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault()
                save.mutate()
            }}
        >
            <div className="flex flex-col gap-1.5">
                <label htmlFor={urlId} className={FIELD_LABEL}>
                    Address on the web
                </label>
                <input
                    id={urlId}
                    type="url"
                    value={url}
                    required={true}
                    maxLength={2000}
                    // biome-ignore lint/a11y/noAutofocus: the dialog opens to type an address
                    autoFocus={true}
                    onChange={(event) => setUrl(event.target.value)}
                    className={FIELD}
                />
            </div>
            <fieldset className="flex flex-col gap-2">
                <legend className={`${FIELD_LABEL} mb-1.5`}>Mail of</legend>
                {mailboxAddresses.map((address) => (
                    <label key={address} className="flex items-center gap-3">
                        <input
                            type="checkbox"
                            checked={addresses.includes(address)}
                            onChange={(event) =>
                                setAddresses(
                                    event.target.checked
                                        ? [...addresses, address]
                                        : addresses.filter((other) => other !== address)
                                )
                            }
                            className="size-4 accent-[var(--primary)]"
                        />
                        {address}
                    </label>
                ))}
                <p className="text-muted text-xs">With none chosen, the mail of every address.</p>
            </fieldset>
            <label className="flex items-start gap-3">
                <input
                    type="checkbox"
                    checked={includeText}
                    onChange={(event) => setIncludeText(event.target.checked)}
                    className="mt-1 size-4 accent-[var(--primary)]"
                />
                <span>
                    Include the text of each message
                    <span className="block text-muted text-xs">
                        Without it, the receiver gets the sender, the subject and a snippet.
                    </span>
                </span>
            </label>
            {save.error ? (
                <p role="alert" className="text-danger text-sm">
                    {problemOf(save.error)}
                </p>
            ) : null}
            <div className="mt-2 flex justify-end gap-2">
                <DialogClose asChild={true}>
                    <QuietButton>Cancel</QuietButton>
                </DialogClose>
                <PrimaryButton type="submit" disabled={save.isPending}>
                    {current ? 'Save' : 'Add'}
                </PrimaryButton>
            </div>
        </form>
    )
}

function Secret({ secret }: { secret: string }) {
    const [shown, setShown] = useState(false)
    return (
        <div className="flex flex-wrap items-center gap-2">
            <span className={FIELD_LABEL}>Secret</span>
            {shown ? (
                <ReadOnlyField
                    label="Secret"
                    value={secret}
                    className="h-8 w-96 rounded-lg bg-sunken px-2 font-mono text-xs"
                />
            ) : (
                <span className="font-mono text-muted text-xs">whsec_••••••••••••</span>
            )}
            <QuietButton className="h-8 px-3" onClick={() => setShown(!shown)}>
                {shown ? 'Hide' : 'Show'}
            </QuietButton>
            <QuietButton
                className="h-8 px-3"
                onClick={() => copyToClipboard(secret, 'The secret is copied.')}
            >
                <Copy size={14} />
                Copy
            </QuietButton>
        </div>
    )
}

function WebhookCard({ webhook, edit }: { webhook: Webhook; edit: () => void }) {
    const [deleting, setDeleting] = useState(false)
    const [wanted, setWanted] = useState<boolean | null>(null)
    if (wanted !== null && wanted === webhook.enabled) setWanted(null)
    const enabled = wanted ?? webhook.enabled
    const toggle = useMutation({
        mutationFn: (on: boolean) => mailbox.changeWebhook(webhook.id, { enabled: on }),
        onSuccess: replace,
        onError: (error) => {
            setWanted(null)
            showToast(problemOf(error))
        },
    })
    const test = useMutation({
        mutationFn: () => mailbox.testWebhook(webhook.id),
        onSuccess: (delivery) => {
            refresh()
            showToast(
                delivery.state === 'delivered'
                    ? `The test was delivered (${delivery.lastStatus}).`
                    : `The test failed: ${[delivery.lastStatus, delivery.lastAnswer].filter(Boolean).join(' ')}`
            )
        },
        onError: (error) => showToast(problemOf(error)),
    })
    const remove = useMutation({
        mutationFn: () => mailbox.removeWebhook(webhook.id),
        onSuccess: () => {
            refresh()
            showToast('The webhook is deleted.')
        },
        onError: (error) => showToast(problemOf(error)),
    })
    const scope = webhook.addresses.length > 0 ? webhook.addresses.join(', ') : 'every address'
    return (
        <li
            aria-label={webhook.url}
            className="flex flex-col gap-3 rounded-xl border border-line-strong p-4"
        >
            <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{webhook.url}</p>
                    <p className="text-muted text-xs">
                        Mail of {scope} ·{' '}
                        {webhook.includeText ? 'with its text' : 'without its text'}
                    </p>
                </div>
                <label className="flex shrink-0 items-center gap-2 text-sm">
                    <input
                        type="checkbox"
                        role="switch"
                        checked={enabled}
                        aria-checked={enabled}
                        disabled={toggle.isPending}
                        onChange={(event) => {
                            setWanted(event.target.checked)
                            toggle.mutate(event.target.checked)
                        }}
                        className="size-4 accent-[var(--primary)]"
                    />
                    On
                </label>
            </div>
            {webhook.disabledReason ? (
                <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-danger text-sm">
                    {webhook.disabledReason}
                </p>
            ) : null}
            <Secret secret={webhook.secret} />
            <div className="flex flex-wrap">
                <QuietButton disabled={test.isPending} onClick={() => test.mutate()}>
                    {test.isPending ? 'Sending a test…' : 'Send a test'}
                </QuietButton>
                <QuietButton onClick={edit}>Edit</QuietButton>
                <QuietButton onClick={() => setDeleting(true)}>Delete</QuietButton>
            </div>
            <Deliveries deliveries={webhook.deliveries} />
            <ConfirmDialog
                opening={{ open: deleting, onOpenChange: setDeleting }}
                title="Delete this webhook?"
                text={`The mailbox stops posting to ${webhook.url}, and its deliveries are deleted.`}
                confirm="Delete"
                onConfirm={() => remove.mutate()}
            />
        </li>
    )
}

export function WebhookSettings({ me }: { me: Me }) {
    const webhooks = useWebhooks()
    const [editing, setEditing] = useState<Editing | null>(null)
    let list: ReactNode
    if (webhooks.isPending) list = <div role="status" aria-label="Loading" className="h-24" />
    else if (webhooks.isError) {
        list = (
            <p role="alert" className="text-danger">
                {problemOf(webhooks.error)}
            </p>
        )
    } else if (webhooks.data.length === 0) {
        list = <p className="text-muted text-sm">No webhooks yet.</p>
    } else {
        list = (
            <ul aria-label="Webhooks" className="flex flex-col gap-4">
                {webhooks.data.map((webhook) => (
                    <WebhookCard
                        key={webhook.id}
                        webhook={webhook}
                        edit={() => setEditing({ kind: 'existing', webhook })}
                    />
                ))}
            </ul>
        )
    }
    return (
        <SettingsPart
            title="Webhooks"
            about="The mailbox posts to these addresses when mail arrives. Each request is signed with the webhook's secret, as Standard Webhooks sign requests. A delivery that fails is tried again for about a day, and then the webhook is switched off."
        >
            <div className="flex flex-wrap items-center gap-3">
                <PrimaryButton onClick={() => setEditing({ kind: 'new' })}>
                    <Plus size={16} />
                    Add a webhook
                </PrimaryButton>
                <a
                    href={HOW_TO_CHECK}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent text-sm hover:underline"
                >
                    How to check a signature
                </a>
            </div>
            <div className="mt-4 max-w-3xl">{list}</div>
            <FormDialog
                opening={{ open: editing !== null, onOpenChange: () => setEditing(null) }}
                title={editing?.kind === 'existing' ? 'Edit webhook' : 'Add a webhook'}
            >
                {editing ? (
                    <WebhookForm
                        editing={editing}
                        mailboxAddresses={me.addresses}
                        close={() => setEditing(null)}
                    />
                ) : null}
            </FormDialog>
        </SettingsPart>
    )
}
