import type { Me } from '@flaremail/worker/contract'
import { newPassword } from '@flaremail/worker/password'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { PrimaryButton } from '#ui/button.tsx'
import { mailbox } from '@/lib/connection.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'
import { Panel } from '@/people/sign-in.tsx'
import { PasswordField, SavedUsername, UsernameField } from '@/people/sign-in-fields.tsx'
import { NEW_PASSWORD_HINT, signInProblem } from '@/people/sign-in-text.ts'

export function ChoosePassword({ me }: { me: Me }) {
    const [username, setUsername] = useState('')
    const [password, setPassword] = useState('')
    const save = useMutation({
        mutationFn: async () => {
            if (!me.username) await mailbox.chooseUsername(username)
            await mailbox.changePassword({ password: await newPassword(password) })
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: mailKeys.me }),
    })
    const busy = save.isPending || save.isSuccess
    return (
        <Panel title={me.username ? 'Choose a password' : 'Choose a username and password'}>
            <p className="mt-2 text-muted">
                {me.username
                    ? `You sign in as ${me.username} with it, on this and other devices.`
                    : 'You sign in with them on this and other devices.'}
            </p>
            <form
                className="mt-6 flex flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault()
                    save.mutate()
                }}
            >
                {me.username ? (
                    <SavedUsername username={me.username} />
                ) : (
                    <UsernameField value={username} onChange={setUsername} autoFocus={true} />
                )}
                <PasswordField
                    label="New password"
                    kind="new"
                    value={password}
                    onChange={setPassword}
                    hint={NEW_PASSWORD_HINT}
                />
                <PrimaryButton type="submit" disabled={busy}>
                    {busy ? 'Saving…' : 'Save password'}
                </PrimaryButton>
                {save.error ? (
                    <p role="alert" className="text-danger">
                        {signInProblem(save.error)}
                    </p>
                ) : null}
            </form>
        </Panel>
    )
}
