import type { Me } from '@flaremail/worker/contract'
import { newPassword } from '@flaremail/worker/password'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { PrimaryButton } from '#ui/button.tsx'
import { showToast } from '#ui/toast.ts'
import { mailbox } from '@/lib/connection.ts'
import { mailKeys, queryClient } from '@/lib/queries.ts'
import { keyOf } from '@/people/session.ts'
import { PasswordField, SavedUsername } from '@/people/sign-in-fields.tsx'
import { NEW_PASSWORD_HINT, signInProblem } from '@/people/sign-in-text.ts'
import { SettingsPart } from '@/settings/parts.tsx'

export function PasswordSettings({ me }: { me: Me }) {
    const [current, setCurrent] = useState('')
    const [password, setPassword] = useState('')
    const change = useMutation({
        mutationFn: async () => {
            const currentKey = me.hasPassword
                ? await keyOf(mailbox, { username: me.username ?? '', password: current })
                : undefined
            await mailbox.changePassword({
                ...(currentKey ? { current: currentKey } : {}),
                password: await newPassword(password),
            })
        },
        onSuccess: () => {
            setCurrent('')
            setPassword('')
            queryClient.invalidateQueries({ queryKey: mailKeys.me })
            showToast('Your password is changed.')
        },
    })
    return (
        <SettingsPart
            title="Password"
            about={`${me.username ? `You sign in as ${me.username} with it. ` : ''}Your devices stay signed in when you change it.`}
        >
            <form
                className="flex max-w-sm flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault()
                    change.mutate()
                }}
            >
                {me.username ? <SavedUsername username={me.username} /> : null}
                {me.hasPassword ? (
                    <PasswordField
                        label="Current password"
                        kind="current"
                        value={current}
                        onChange={setCurrent}
                    />
                ) : null}
                <PasswordField
                    label="New password"
                    kind="new"
                    value={password}
                    onChange={setPassword}
                    hint={NEW_PASSWORD_HINT}
                />
                <div>
                    <PrimaryButton type="submit" disabled={change.isPending}>
                        {change.isPending ? 'Saving…' : 'Change password'}
                    </PrimaryButton>
                </div>
                {change.error ? (
                    <p role="alert" className="text-danger text-sm">
                        {signInProblem(change.error)}
                    </p>
                ) : null}
            </form>
        </SettingsPart>
    )
}
