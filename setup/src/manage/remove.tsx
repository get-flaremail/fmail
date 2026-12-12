import type { Mailbox, Removal } from '@flaremail/worker/setup/model'
import {
    prepareRemoval,
    type RemoveStep,
    WorkerUnreachableError,
} from '@flaremail/worker/setup/remove'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { ConfirmDialog } from '#ui/dialog.tsx'
import { setup } from '@/lib/host.ts'
import { runRemoval, useRemovalState } from '@/manage/removal.ts'
import { Actions, Card } from '@/setup/parts.tsx'

const STEP_TEXT: Record<RemoveStep, string> = {
    rules: 'Putting the routing rules back…',
    files: 'Deleting the mail files…',
    worker: 'Deleting the mail Worker…',
    bucket: 'Deleting the storage…',
    sending: 'Turning sending off…',
}

const CHECKBOX = 'mt-1 size-4 shrink-0 accent-[var(--primary)]'

const domainsOf = (mailbox: Mailbox) => mailbox.domains.map((domain) => domain.name).join(', ')

export function Removed({ removal }: { removal: Removal }) {
    const { mailbox, choices } = removal
    return (
        <Card title="Your mailbox is removed">
            {choices.deleteMail ? (
                <p>
                    The mail Worker and its storage are deleted, and mail for {domainsOf(mailbox)}{' '}
                    goes where it went before.
                </p>
            ) : (
                <p>
                    Mail for {domainsOf(mailbox)} goes where it went before. The mailbox stays in
                    your account with all of its mail, at {new URL(mailbox.url).host}. Setting up a
                    mailbox again connects it to a domain.
                </p>
            )}
            <Actions>
                <PrimaryButton onClick={() => location.assign('/')}>
                    Set up a new mailbox
                </PrimaryButton>
            </Actions>
        </Card>
    )
}

export function FinishRemoving({ removal }: { removal: Removal }) {
    const state = useRemovalState()
    if (state.kind === 'running') {
        return (
            <Card title="Removing the mailbox">
                <p role="status" className="text-muted">
                    {state.step ? STEP_TEXT[state.step] : 'Starting…'}
                </p>
            </Card>
        )
    }
    return (
        <Card title="Finish removing the mailbox">
            <p>
                Removing the mailbox stopped before it was done. Setup does not run until it is
                finished.
            </p>
            {state.kind === 'failed' ? (
                <p role="alert" className="text-danger">
                    {state.message}
                </p>
            ) : null}
            <Actions>
                <PrimaryButton onClick={() => runRemoval(removal)}>Finish removing</PrimaryButton>
            </Actions>
        </Card>
    )
}

export function RemoveSection({ mailbox }: { mailbox: Mailbox }) {
    const [deleteMail, setDeleteMail] = useState(true)
    const [removeSending, setRemoveSending] = useState(true)
    const [asking, setAsking] = useState(false)
    const prepare = useMutation({
        mutationFn: (force: boolean) =>
            prepareRemoval(setup.context, {
                mailbox,
                choices: { deleteMail, removeSending },
                force,
            }),
        onSuccess: runRemoval,
    })
    const unreachable = prepare.error instanceof WorkerUnreachableError
    return (
        <Card title="Remove the mailbox">
            <p>
                Removing undoes setup: the routing rules go back to what they were. Your domains and
                their other records stay.
            </p>
            <label className="flex items-start gap-3">
                <input
                    type="checkbox"
                    checked={deleteMail}
                    onChange={(event) => setDeleteMail(event.target.checked)}
                    className={CHECKBOX}
                />
                <span>
                    Delete the mail
                    <span className="block text-muted text-sm">
                        The mail Worker, its database and every message and file. Without this, the
                        mailbox stays in your account with all of its mail, and gets no new mail.
                    </span>
                </span>
            </label>
            <label className="flex items-start gap-3">
                <input
                    type="checkbox"
                    checked={removeSending}
                    onChange={(event) => setRemoveSending(event.target.checked)}
                    className={CHECKBOX}
                />
                <span>
                    Turn sending off
                    <span className="block text-muted text-sm">
                        Email Sending for the mailbox's domains. Their DMARC records stay.
                    </span>
                </span>
            </label>
            {prepare.isError ? (
                <p role="alert" className="text-danger">
                    {prepare.error.message}
                </p>
            ) : null}
            <Actions>
                <PrimaryButton disabled={prepare.isPending} onClick={() => setAsking(true)}>
                    Remove the mailbox
                </PrimaryButton>
                {unreachable ? (
                    <QuietButton disabled={prepare.isPending} onClick={() => prepare.mutate(true)}>
                        Remove it anyway
                    </QuietButton>
                ) : null}
            </Actions>
            <ConfirmDialog
                opening={{ open: asking, onOpenChange: setAsking }}
                title="Remove the mailbox?"
                text={
                    deleteMail
                        ? 'The mail Worker and every message are deleted. This cannot be undone.'
                        : 'Mail for the domain goes where it went before. The mailbox stays in your account with all of its mail.'
                }
                confirm="Remove"
                onConfirm={() => prepare.mutate(false)}
            />
        </Card>
    )
}
