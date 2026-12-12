import type { CodeResult, Me, Role, User } from '@flaremail/worker/contract'
import { newPassword } from '@flaremail/worker/password'
import { useMutation } from '@tanstack/react-query'
import Copy from 'lucide-react/icons/copy'
import UserPlus from 'lucide-react/icons/user-plus'
import { type ReactNode, useId, useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { ConfirmDialog, DialogClose, FormDialog } from '#ui/dialog.tsx'
import { ReadOnlyField } from '#ui/read-only-field.tsx'
import { showToast } from '#ui/toast.ts'
import { mailbox, problemOf, signInLink } from '@/lib/connection.ts'
import { exactDate } from '@/lib/format.ts'
import { mailKeys, queryClient, usePeople } from '@/lib/queries.ts'
import { PasswordField, UsernameField } from '@/people/sign-in-fields.tsx'
import { signInProblem } from '@/people/sign-in-text.ts'
import { copyToClipboard } from '@/settings/clipboard.ts'
import { SettingsPart } from '@/settings/parts.tsx'
import { FIELD, FIELD_LABEL } from '@/settings/styles.ts'

type Editing = { kind: 'new' } | { kind: 'existing'; person: User }

type Open =
    | { kind: 'none' }
    | { kind: 'edit'; editing: Editing }
    | { kind: 'invite'; person: User }
    | { kind: 'reset'; person: User }
    | { kind: 'remove'; person: User }

function nameOf(person: User) {
    return person.name || (person.role === 'owner' ? 'Owner' : 'Member')
}

const resetText = (person: User) =>
    person.hasPassword === false ? 'Set password' : 'Reset password'

function resetTitle(open: Open) {
    if (open.kind !== 'reset') return 'Reset password'
    return open.person.hasPassword === false
        ? `Set a password for ${nameOf(open.person)}`
        : `Reset the password of ${nameOf(open.person)}`
}

function refresh() {
    queryClient.invalidateQueries({ queryKey: mailKeys.people })
    queryClient.invalidateQueries({ queryKey: mailKeys.devices })
}

function PersonForm({
    editing,
    mailboxAddresses,
    close,
    onAdded,
}: {
    editing: Editing
    mailboxAddresses: readonly string[]
    close: () => void
    onAdded: (person: User) => void
}) {
    const current = editing.kind === 'existing' ? editing.person : null
    const [name, setName] = useState(current?.name ?? '')
    const [role, setRole] = useState<Role>(current?.role ?? 'member')
    const [addresses, setAddresses] = useState<readonly string[]>(current?.addresses ?? [])
    const [username, setUsername] = useState(current?.username ?? '')
    const [password, setPassword] = useState('')
    const nameId = useId()
    const save = useMutation({
        mutationFn: async () => {
            const person = {
                name: name.trim(),
                role,
                addresses: role === 'owner' ? [] : [...addresses],
            }
            if (current) {
                const renamed = username.trim() !== '' && username.trim() !== current.username
                await mailbox.changePerson(current.id, {
                    ...person,
                    ...(renamed ? { username: username.trim() } : {}),
                })
                return null
            }
            return mailbox.addPerson({
                ...person,
                username: username.trim(),
                ...(password ? { password: await newPassword(password) } : {}),
            })
        },
        onSuccess: (added) => {
            refresh()
            close()
            if (added) onAdded(added)
        },
    })
    const ready =
        name.trim() !== '' && username.trim() !== '' && (role === 'owner' || addresses.length > 0)
    return (
        <form
            className="mt-4 flex flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault()
                save.mutate()
            }}
        >
            <div className="flex flex-col gap-1.5">
                <label htmlFor={nameId} className={FIELD_LABEL}>
                    Name
                </label>
                <input
                    id={nameId}
                    value={name}
                    maxLength={100}
                    required={true}
                    // biome-ignore lint/a11y/noAutofocus: the dialog opens to type a name
                    autoFocus={true}
                    onChange={(event) => setName(event.target.value)}
                    className={FIELD}
                />
            </div>
            <UsernameField value={username} onChange={setUsername} whose="other" />
            {current ? null : (
                <PasswordField
                    label="Password"
                    kind="new or none"
                    value={password}
                    onChange={setPassword}
                    hint="Leave it empty for the user to enter their own password."
                    whose="other"
                />
            )}
            <fieldset className="flex flex-col gap-2">
                <legend className={`${FIELD_LABEL} mb-1.5`}>Role</legend>
                <label className="flex items-start gap-3">
                    <input
                        type="radio"
                        name="role"
                        checked={role === 'member'}
                        onChange={() => setRole('member')}
                        className="mt-1 size-4 accent-[var(--primary)]"
                    />
                    <span>
                        Member
                        <span className="block text-muted text-xs">
                            Reads and sends with the addresses you select below
                        </span>
                    </span>
                </label>
                <label className="flex items-start gap-3">
                    <input
                        type="radio"
                        name="role"
                        checked={role === 'owner'}
                        onChange={() => setRole('owner')}
                        className="mt-1 size-4 accent-[var(--primary)]"
                    />
                    <span>
                        Owner
                        <span className="block text-muted text-xs">
                            Manages people and sees the entire mailbox
                        </span>
                    </span>
                </label>
            </fieldset>
            {role === 'member' ? (
                <fieldset className="flex flex-col gap-2">
                    <legend className={`${FIELD_LABEL} mb-1.5`}>Addresses</legend>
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
                </fieldset>
            ) : null}
            {save.error ? (
                <p role="alert" className="text-danger text-sm">
                    {problemOf(save.error)}
                </p>
            ) : null}
            <div className="mt-2 flex justify-end gap-2">
                <DialogClose asChild={true}>
                    <QuietButton>Cancel</QuietButton>
                </DialogClose>
                <PrimaryButton type="submit" disabled={save.isPending || !ready}>
                    {current ? 'Save' : 'Add'}
                </PrimaryButton>
            </div>
        </form>
    )
}

function ResetPassword({
    person,
    close,
    onCleared,
}: {
    person: User
    close: () => void
    onCleared: (person: User) => void
}) {
    const [password, setPassword] = useState('')
    const reset = useMutation({
        mutationFn: async () =>
            mailbox.resetPassword(person.id, password ? await newPassword(password) : null),
        onSuccess: () => {
            refresh()
            close()
            if (password) {
                showToast(`${nameOf(person)} is signed out, and signs in with the new password.`)
            } else onCleared(person)
        },
    })
    return (
        <form
            className="mt-4 flex flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault()
                reset.mutate()
            }}
        >
            <p className="text-muted text-sm">
                {nameOf(person)} is signed out on every device, and signs in again with the new
                password.
            </p>
            <PasswordField
                label="New password"
                kind="new or none"
                value={password}
                onChange={setPassword}
                hint="Leave it empty to send the user an invitation to enter their own password."
                whose="other"
            />
            {reset.error ? (
                <p role="alert" className="text-danger text-sm">
                    {signInProblem(reset.error)}
                </p>
            ) : null}
            <div className="mt-2 flex justify-end gap-2">
                <DialogClose asChild={true}>
                    <QuietButton>Cancel</QuietButton>
                </DialogClose>
                <PrimaryButton type="submit" disabled={reset.isPending}>
                    {resetText(person)}
                </PrimaryButton>
            </div>
        </form>
    )
}

function Invitation({
    person,
    code,
    error,
}: {
    person: User
    code: CodeResult | undefined
    error: Error | null
}) {
    if (error) {
        return (
            <p role="alert" className="mt-4 text-danger text-sm">
                {problemOf(error)}
            </p>
        )
    }
    if (!code) return <div role="status" aria-label="Making the link" className="mt-4 h-24" />
    const link = signInLink(code.code)
    return (
        <div className="mt-4 flex flex-col gap-3">
            <p className="text-muted text-sm">
                Send this link to {nameOf(person)}. It signs in one browser as them, once, until{' '}
                {exactDate(code.expiresAt)}.
            </p>
            <ReadOnlyField
                label="Invitation link"
                value={link}
                className="h-10 rounded-lg bg-sunken px-3 text-sm"
            />
            <div className="flex justify-end gap-2">
                <DialogClose asChild={true}>
                    <QuietButton>Done</QuietButton>
                </DialogClose>
                <PrimaryButton onClick={() => copyToClipboard(link, 'The link is copied.')}>
                    <Copy size={16} />
                    Copy the link
                </PrimaryButton>
            </div>
        </div>
    )
}

function PersonRow({ person, me, open }: { person: User; me: Me; open: (next: Open) => void }) {
    const addresses = person.role === 'owner' ? 'Every address' : person.addresses.join(', ')
    const devices = person.devices === 1 ? 'one device' : `${person.devices} devices`
    const signsInAs = [
        person.username ?? null,
        person.hasPassword === false ? 'no password yet' : null,
    ].filter((part) => part !== null)
    return (
        <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
            <div className="min-w-0 flex-1">
                <p className="truncate">
                    {nameOf(person)}
                    {person.id === me.id ? (
                        <span className="ml-2 text-muted text-xs">You</span>
                    ) : null}
                </p>
                <p className="truncate text-muted text-xs">
                    {[
                        person.role === 'owner' ? 'Owner' : 'Member',
                        ...signsInAs,
                        addresses,
                        devices,
                    ].join(' · ')}
                </p>
            </div>
            <div className="flex">
                {person.id === me.id ? null : (
                    <QuietButton onClick={() => open({ kind: 'invite', person })}>
                        Invite
                    </QuietButton>
                )}
                <QuietButton
                    onClick={() => open({ kind: 'edit', editing: { kind: 'existing', person } })}
                >
                    Edit
                </QuietButton>
                {person.id === me.id || !person.username ? null : (
                    <QuietButton onClick={() => open({ kind: 'reset', person })}>
                        {resetText(person)}
                    </QuietButton>
                )}
                {person.id === me.id ? null : (
                    <QuietButton onClick={() => open({ kind: 'remove', person })}>
                        Remove
                    </QuietButton>
                )}
            </div>
        </li>
    )
}

export function PeopleSettings({ me }: { me: Me }) {
    const people = usePeople()
    const [open, setOpen] = useState<Open>({ kind: 'none' })
    const close = () => setOpen({ kind: 'none' })
    const invite = useMutation({
        mutationFn: (person: User) => mailbox.makeCode({ kind: 'invite', userId: person.id }),
    })
    const show = (next: Open) => {
        setOpen(next)
        if (next.kind === 'invite') invite.mutate(next.person)
    }
    const remove = useMutation({
        mutationFn: (person: User) => mailbox.removePerson(person.id),
        onSuccess: (_, person) => {
            refresh()
            showToast(`${nameOf(person)} is removed, and signed out on every device.`)
        },
        onError: (error) => showToast(problemOf(error)),
    })
    let list: ReactNode
    if (people.isPending) list = <div role="status" aria-label="Loading" className="h-24" />
    else if (people.isError) {
        list = (
            <p role="alert" className="text-danger">
                {problemOf(people.error)}
            </p>
        )
    } else {
        list = (
            <ul aria-label="People" className="divide-y divide-line">
                {people.data.map((person) => (
                    <PersonRow key={person.id} person={person} me={me} open={show} />
                ))}
            </ul>
        )
    }
    return (
        <SettingsPart
            title="People"
            about="A member reads and sends with the addresses that you give them. Each person has their own labels, drafts and devices, and can share a draft with everyone who has its address."
        >
            <PrimaryButton onClick={() => show({ kind: 'edit', editing: { kind: 'new' } })}>
                <UserPlus size={16} />
                Add a person
            </PrimaryButton>
            <div className="mt-4">{list}</div>
            <FormDialog
                opening={{ open: open.kind === 'edit', onOpenChange: close }}
                title={
                    open.kind === 'edit' && open.editing.kind === 'existing'
                        ? 'Edit person'
                        : 'Add a person'
                }
            >
                {open.kind === 'edit' ? (
                    <PersonForm
                        editing={open.editing}
                        mailboxAddresses={me.addresses}
                        close={close}
                        onAdded={(person) =>
                            person.hasPassword
                                ? showToast(
                                      `${nameOf(person)} signs in as ${person.username} with the password that you gave.`
                                  )
                                : show({ kind: 'invite', person })
                        }
                    />
                ) : null}
            </FormDialog>
            <FormDialog
                opening={{ open: open.kind === 'reset', onOpenChange: close }}
                title={resetTitle(open)}
            >
                {open.kind === 'reset' ? (
                    <ResetPassword
                        person={open.person}
                        close={close}
                        onCleared={(person) => show({ kind: 'invite', person })}
                    />
                ) : null}
            </FormDialog>
            <FormDialog
                opening={{ open: open.kind === 'invite', onOpenChange: close }}
                title={open.kind === 'invite' ? `Invite ${nameOf(open.person)}` : 'Invite'}
            >
                {open.kind === 'invite' ? (
                    <Invitation
                        person={open.person}
                        code={invite.isPending ? undefined : invite.data}
                        error={invite.error}
                    />
                ) : null}
            </FormDialog>
            <ConfirmDialog
                opening={{ open: open.kind === 'remove', onOpenChange: close }}
                title={open.kind === 'remove' ? `Remove ${nameOf(open.person)}?` : 'Remove'}
                text="They are signed out on every device, and their labels and personal drafts are deleted. Mail and the drafts that they shared stay."
                confirm="Remove"
                onConfirm={() => {
                    if (open.kind === 'remove') remove.mutate(open.person)
                }}
            />
        </SettingsPart>
    )
}
