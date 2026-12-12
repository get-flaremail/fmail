import { TOKEN_PAGE_URL } from '@flaremail/worker/setup/cloudflare/permissions'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { PrimaryButton } from '#ui/button.tsx'
import { saveToken, sessionKey } from '@/lib/session.ts'
import { Actions, Card, OutLink } from '@/setup/parts.tsx'

export function TokenForm() {
    const [token, setToken] = useState('')
    const [problem, setProblem] = useState<string | null>(null)
    const queryClient = useQueryClient()
    const fieldId = useId()
    const save = useMutation({
        mutationFn: () => saveToken(token.trim()),
        onSuccess: async (refusal) => {
            if (refusal) setProblem(refusal)
            else await queryClient.invalidateQueries({ queryKey: sessionKey })
        },
        onError: (error) => setProblem(error.message),
    })
    return (
        <Card title="Connect your Cloudflare account">
            <p>
                Setup installs your mailbox in your own Cloudflare account. For that, it needs an
                API token of the account.
            </p>
            <ol className="flex list-decimal flex-col gap-1 pl-5">
                <li>
                    Create a token on Cloudflare's page, where the permissions that setup needs are
                    already filled in.
                </li>
                <li>Copy the token, and paste it here.</li>
            </ol>
            <Actions>
                <OutLink look="quiet" href={TOKEN_PAGE_URL}>
                    Create a token
                </OutLink>
            </Actions>
            <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                    event.preventDefault()
                    setProblem(null)
                    save.mutate()
                }}
            >
                <label htmlFor={fieldId} className="font-medium text-sm">
                    API token
                </label>
                <input
                    id={fieldId}
                    type="password"
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    className="h-10 rounded-lg border border-line-strong bg-surface px-3 font-mono"
                />
                {problem ? (
                    <p role="alert" className="text-danger text-sm">
                        {problem}
                    </p>
                ) : null}
                <Actions>
                    <PrimaryButton type="submit" disabled={!token.trim() || save.isPending}>
                        Continue
                    </PrimaryButton>
                </Actions>
            </form>
            <p className="text-muted text-sm">
                This site keeps the token in a cookie that only its server can read, and stores
                nothing.{' '}
                <strong className="font-semibold">Your mail never passes through it.</strong>
            </p>
        </Card>
    )
}
