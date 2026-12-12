import { useQuery } from '@tanstack/react-query'
import * as z from 'zod/mini'
import { forgetChoices, server, setup } from './host.ts'
import { sessionSchema } from './server-contract.ts'

export const sessionKey = ['session'] as const

export function useSession() {
    return useQuery({
        queryKey: sessionKey,
        queryFn: async () => sessionSchema.parse(await (await server('/api/session')).json()),
        staleTime: Number.POSITIVE_INFINITY,
        retry: false,
    })
}

const cloudflareRefusalSchema = z.object({
    errors: z.array(z.object({ message: z.string() })),
})

export async function saveToken(token: string) {
    const response = await server('/api/session', {
        method: 'PUT',
        body: JSON.stringify({ token }),
        headers: { 'content-type': 'application/json' },
    })
    if (response.ok) return null
    const refusal = cloudflareRefusalSchema.safeParse(await response.json().catch(() => null))
    const reason = refusal.success
        ? refusal.data.errors.map((error) => error.message).join(' ')
        : ''
    return `Cloudflare did not accept this token.${reason ? ` It said: ${reason}` : ''}`
}

export async function forgetToken() {
    await server('/api/session', { method: 'DELETE' })
    forgetChoices()
    setup.reset()
}
