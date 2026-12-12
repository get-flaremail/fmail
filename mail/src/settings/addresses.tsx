import type { Copy, MailboxSettings, Me, OtherMail, Settings } from '@flaremail/worker/contract'
import { useMutation } from '@tanstack/react-query'
import { type ReactNode, useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { ConfirmDialog } from '#ui/dialog.tsx'
import { showToast } from '#ui/toast.ts'
import { mailbox, problemOf } from '@/lib/connection.ts'
import {
    mailKeys,
    queryClient,
    useCopies,
    useMailboxSettings,
    useMailSettings,
} from '@/lib/queries.ts'
import { Choices, SettingsPart } from '@/settings/parts.tsx'
import { FIELD, FIELD_LABEL } from '@/settings/styles.ts'

const RECIPIENTS_SCREEN = `${import.meta.env.SETUP_URL}/recipients`

function otherMailChoices(copies: readonly string[], domains: number) {
    const refuse =
        copies.length === 0
            ? 'Refuse it, so that the sender learns that the address does not exist'
            : copies.length === 1 && domains === 1
              ? `Only forward it to ${copies[0]}`
              : 'Only forward it to the copy for its domain, and refuse the rest'
    const choices: readonly { value: OtherMail; label: string }[] = [
        { value: 'keep', label: 'Keep it in Other addresses, without notifications' },
        { value: 'refuse', label: refuse },
    ]
    return choices
}

function saveCopy(key: string, typed: string) {
    const to = typed.trim()
    return to ? mailbox.setCopy(key, { to }) : mailbox.removeCopy(key)
}

function copyChanged(typed: string, saved: Copy | null) {
    return typed.trim().toLowerCase() !== (saved?.to ?? '')
}

function VerifyLink({ address }: { address: string }) {
    return (
        <a
            href={`${RECIPIENTS_SCREEN}?address=${encodeURIComponent(address)}`}
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
        >
            Verify it in setup
        </a>
    )
}

// Cloudflare forwards only to an address that the account verified, which the setup app does
function CopyField({
    label,
    value,
    saved,
    onChange,
}: {
    label: string
    value: string
    saved: Copy | null
    onChange: (value: string) => void
}) {
    const id = useId()
    const typed = value.trim().toLowerCase()
    return (
        <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className={FIELD_LABEL}>
                {label}
            </label>
            <input
                id={id}
                type="email"
                value={value}
                maxLength={320}
                autoComplete="off"
                spellCheck={false}
                placeholder="name@example.com"
                onChange={(event) => onChange(event.target.value)}
                className={FIELD}
            />
            {saved?.refused && saved.to === typed ? (
                <p role="alert" className="text-danger text-xs">
                    Cloudflare did not forward the last copy to {saved.to}. It forwards only to an
                    address that your account verified. <VerifyLink address={saved.to} />
                </p>
            ) : (
                <p className="text-muted text-xs">
                    Cloudflare forwards a copy only to an address that your account verified.{' '}
                    {typed ? <VerifyLink address={typed} /> : null}
                </p>
            )}
        </div>
    )
}

async function addressesChanged(addresses: readonly string[]) {
    await queryClient.refetchQueries({ queryKey: mailKeys.settings })
    queryClient.setQueryData<Me>(mailKeys.me, (me) => me && { ...me, addresses: [...addresses] })
    for (const queryKey of [mailKeys.mailbox, mailKeys.people, mailKeys.lists, mailKeys.status]) {
        queryClient.invalidateQueries({ queryKey })
    }
}

function AddressForm({
    address,
    settings,
    me,
    copies,
    children,
}: {
    address: string
    settings: Settings
    me: Me
    copies?: readonly Copy[]
    children?: ReactNode
}) {
    const savedCopy = copies?.find((each) => each.key === address) ?? null
    const [name, setName] = useState(settings.names[address] ?? '')
    const [signature, setSignature] = useState(settings.signatures[address] ?? '')
    const [copyTo, setCopyTo] = useState(savedCopy?.to ?? '')
    const nameId = useId()
    const signatureId = useId()
    const detailsChanged =
        name.trim() !== (settings.names[address] ?? '') ||
        signature.trim() !== (settings.signatures[address] ?? '')
    const copyIsNew = copies !== undefined && copyChanged(copyTo, savedCopy)
    const save = useMutation({
        mutationFn: async () => ({
            settings: detailsChanged
                ? await mailbox.saveAddress(address, {
                      name: name.trim(),
                      signature: signature.trim(),
                  })
                : null,
            copies: copyIsNew ? await saveCopy(address, copyTo) : null,
        }),
        onSuccess: (saved) => {
            if (saved.settings) queryClient.setQueryData(mailKeys.settings, saved.settings)
            if (saved.copies) queryClient.setQueryData(mailKeys.copies, saved.copies)
            showToast(`${address} is saved.`)
        },
    })
    const changed = detailsChanged || copyIsNew
    return (
        <SettingsPart title={address}>
            <form
                className="flex max-w-xl flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault()
                    save.mutate()
                }}
            >
                <div className="flex flex-col gap-1.5">
                    <label htmlFor={nameId} className={FIELD_LABEL}>
                        Name that recipients see
                    </label>
                    <input
                        id={nameId}
                        value={name}
                        maxLength={200}
                        placeholder={me.name || address}
                        onChange={(event) => setName(event.target.value)}
                        className={FIELD}
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <label htmlFor={signatureId} className={FIELD_LABEL}>
                        Signature
                    </label>
                    <textarea
                        id={signatureId}
                        value={signature}
                        maxLength={2000}
                        rows={4}
                        onChange={(event) => setSignature(event.target.value)}
                        className={`${FIELD} h-auto py-2`}
                    />
                    <p className="text-muted text-xs">
                        New messages and replies from this address start with it.
                    </p>
                </div>
                {copies ? (
                    <CopyField
                        label="Forward a copy to"
                        value={copyTo}
                        saved={savedCopy}
                        onChange={setCopyTo}
                    />
                ) : null}
                {save.error ? (
                    <p role="alert" className="text-danger text-sm">
                        {problemOf(save.error)}
                    </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                    <PrimaryButton type="submit" disabled={save.isPending || !changed}>
                        Save
                    </PrimaryButton>
                    {children}
                </div>
            </form>
        </SettingsPart>
    )
}

function RemoveAddress({ address }: { address: string }) {
    const remove = useMutation({
        mutationFn: () => mailbox.removeAddress(address),
        onSuccess: async (addresses) => {
            await addressesChanged(addresses)
            showToast(`${address} is removed.`)
        },
    })
    return (
        <>
            <ConfirmDialog
                opening={{
                    trigger: <QuietButton disabled={remove.isPending}>Remove</QuietButton>,
                }}
                title={`Remove ${address}?`}
                text="Its mail no longer comes to the inbox, and the people who have it lose it. Its conversations stay, in Other addresses."
                confirm="Remove"
                onConfirm={() => remove.mutate()}
            />
            {remove.error ? (
                <p role="alert" className="w-full text-danger text-sm">
                    {problemOf(remove.error)}
                </p>
            ) : null}
        </>
    )
}

function AddAddress({ domains }: { domains: readonly string[] }) {
    const [typed, setTyped] = useState('')
    const [domain, setDomain] = useState(domains[0] ?? '')
    const inputId = useId()
    const domainsUnknown = domains.length === 0
    const whole = domainsUnknown || typed.includes('@')
    const address = whole ? typed.trim() : `${typed.trim()}@${domain}`
    const add = useMutation({
        mutationFn: () => mailbox.addAddress({ address }),
        onSuccess: async (addresses) => {
            await addressesChanged(addresses)
            setTyped('')
            showToast(`${address.toLowerCase()} is added.`)
        },
    })
    return (
        <form
            className="flex max-w-xl flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault()
                add.mutate()
            }}
        >
            <div className="flex flex-col gap-1.5">
                <label htmlFor={inputId} className={FIELD_LABEL}>
                    Address
                </label>
                <div className="flex items-center gap-2">
                    <input
                        id={inputId}
                        value={typed}
                        required={true}
                        maxLength={320}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={domainsUnknown ? 'you@example.com' : 'you'}
                        onChange={(event) => setTyped(event.target.value)}
                        className={`${FIELD} min-w-0 flex-1`}
                    />
                    {domains.length === 1 && !whole ? (
                        <span className="text-muted">@{domains[0]}</span>
                    ) : null}
                    {domains.length > 1 && !whole ? (
                        <>
                            <span className="text-muted">@</span>
                            <select
                                aria-label="Domain"
                                value={domain}
                                onChange={(event) => setDomain(event.target.value)}
                                className={FIELD}
                            >
                                {domains.map((each) => (
                                    <option key={each} value={each}>
                                        {each}
                                    </option>
                                ))}
                            </select>
                        </>
                    ) : null}
                </div>
            </div>
            {add.error ? (
                <p role="alert" className="text-danger text-sm">
                    {problemOf(add.error)}
                </p>
            ) : null}
            <div>
                <PrimaryButton type="submit" disabled={add.isPending || typed.trim() === ''}>
                    Add the address
                </PrimaryButton>
            </div>
        </form>
    )
}

function OtherCopyForm({
    domain,
    label,
    saved,
}: {
    domain: string
    label: string
    saved: Copy | null
}) {
    const [copyTo, setCopyTo] = useState(saved?.to ?? '')
    const save = useMutation({
        mutationFn: () => saveCopy(`*@${domain}`, copyTo),
        onSuccess: (copies) => {
            queryClient.setQueryData(mailKeys.copies, copies)
            showToast(copyTo.trim() ? 'The copy is saved.' : 'The copy is stopped.')
        },
    })
    return (
        <form
            className="flex max-w-xl flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault()
                save.mutate()
            }}
        >
            <CopyField label={label} value={copyTo} saved={saved} onChange={setCopyTo} />
            {save.error ? (
                <p role="alert" className="text-danger text-sm">
                    {problemOf(save.error)}
                </p>
            ) : null}
            <div>
                <PrimaryButton
                    type="submit"
                    disabled={save.isPending || !copyChanged(copyTo, saved)}
                >
                    Save
                </PrimaryButton>
            </div>
        </form>
    )
}

function OtherMailChoice({
    otherMail,
    choices,
}: {
    otherMail: OtherMail
    choices: readonly { value: OtherMail; label: string }[]
}) {
    const [chosen, setChosen] = useState(otherMail)
    const change = useMutation({
        mutationFn: (next: OtherMail) => mailbox.changeMailbox({ otherMail: next }),
        onSuccess: (saved) => {
            queryClient.setQueryData(mailKeys.mailbox, saved)
            showToast('Your choice is saved.')
        },
        onError: () => setChosen(otherMail),
    })
    return (
        <>
            <Choices
                name="Mail for other addresses"
                choices={choices}
                value={chosen}
                onChange={(next) => {
                    setChosen(next)
                    change.mutate(next)
                }}
            />
            {change.error ? (
                <p role="alert" className="mt-2 text-danger text-sm">
                    {problemOf(change.error)}
                </p>
            ) : null}
        </>
    )
}

function MailboxParts({
    settings,
    copies,
    children,
}: {
    settings: MailboxSettings
    copies: readonly Copy[]
    children: ReactNode
}) {
    const otherCopies = settings.domains.map((domain) => ({
        domain,
        saved: copies.find((each) => each.key === `*@${domain}`) ?? null,
    }))
    const choices = otherMailChoices(
        otherCopies.flatMap(({ saved }) => (saved ? [saved.to] : [])),
        settings.domains.length
    )
    return (
        <>
            <SettingsPart
                title="Add an address"
                about="If the address received catch-all emails, they will be part of the new inbox."
            >
                <AddAddress key={settings.domains.join()} domains={settings.domains} />
            </SettingsPart>
            {children}
            <SettingsPart
                title="Mail for other addresses"
                about="Mail for an address at your domain that is not on this page."
            >
                <div className="flex flex-col gap-6">
                    <OtherMailChoice
                        key={settings.otherMail}
                        otherMail={settings.otherMail}
                        choices={choices}
                    />
                    {otherCopies.map(({ domain, saved }) => (
                        <OtherCopyForm
                            key={domain}
                            domain={domain}
                            saved={saved}
                            label={
                                settings.domains.length === 1
                                    ? 'Forward a copy to'
                                    : `Forward a copy for ${domain} to`
                            }
                        />
                    ))}
                </div>
            </SettingsPart>
        </>
    )
}

function OwnerAddresses({ me, settings }: { me: Me; settings: Settings }) {
    const mailboxSettings = useMailboxSettings()
    const copies = useCopies()
    const forms = (list?: readonly Copy[]) =>
        me.addresses.map((address) => (
            <AddressForm key={address} address={address} settings={settings} me={me} copies={list}>
                <RemoveAddress address={address} />
            </AddressForm>
        ))
    const failed = (error: Error) => (
        <>
            <p role="alert" className="py-6 text-danger">
                {problemOf(error)}
            </p>
            {forms()}
        </>
    )
    if (mailboxSettings.isPending || copies.isPending)
        return <div role="status" aria-label="Loading" className="h-40" />
    if (mailboxSettings.isError) return failed(mailboxSettings.error)
    if (copies.isError) return failed(copies.error)
    return (
        <MailboxParts settings={mailboxSettings.data} copies={copies.data}>
            {forms(copies.data)}
        </MailboxParts>
    )
}

function MemberAddresses({ me, settings }: { me: Me; settings: Settings }) {
    if (me.addresses.length === 0) {
        return (
            <p className="py-6 text-muted">
                You have no addresses. An owner of the mailbox gives them.
            </p>
        )
    }
    return me.addresses.map((address) => (
        <AddressForm key={address} address={address} settings={settings} me={me} />
    ))
}

export function AddressSettings({ me }: { me: Me }) {
    const settings = useMailSettings()
    if (settings.isPending) return <div role="status" aria-label="Loading" className="h-40" />
    if (settings.isError) {
        return (
            <p role="alert" className="py-6 text-danger">
                {problemOf(settings.error)}
            </p>
        )
    }
    return me.role === 'owner' ? (
        <OwnerAddresses me={me} settings={settings.data} />
    ) : (
        <MemberAddresses me={me} settings={settings.data} />
    )
}

export function FirstAddress() {
    const mailboxSettings = useMailboxSettings()
    const waiting =
        mailboxSettings.data?.otherMail === 'refuse'
            ? 'Until then, this mailbox refuses mail for every address.'
            : 'Until then, mail for any address waits in Other addresses.'
    return (
        <div className="flex min-h-0 flex-1 justify-center overflow-y-auto p-8">
            <div className="flex w-full max-w-md flex-col gap-3 pt-8">
                <h2 className="font-semibold text-lg">Add your first address</h2>
                <p className="text-muted text-sm">Its mail comes to this inbox. {waiting}</p>
                {mailboxSettings.data ? (
                    <AddAddress
                        key={mailboxSettings.data.domains.join()}
                        domains={mailboxSettings.data.domains}
                    />
                ) : null}
                {mailboxSettings.error ? (
                    <p role="alert" className="text-danger text-sm">
                        {problemOf(mailboxSettings.error)}
                    </p>
                ) : null}
            </div>
        </div>
    )
}
