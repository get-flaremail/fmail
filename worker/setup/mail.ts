import * as z from 'zod/mini'
import {
    type ApiErrorCode,
    apiErrorSchema,
    codeResultSchema,
    copyListSchema,
    type DeviceId,
    deviceSchema,
    type EnrollRequest,
    enrollResultSchema,
    eraseFilesResultSchema,
    healthSchema,
    type MailboxPatch,
    mailboxSettingsSchema,
    meSchema,
    type Settings,
    settingsSchema,
    statusSchema,
} from '../shared/contract.ts'
import { fetchOrOffline, HttpError } from './http.ts'

export interface MailEndpoint {
    url: string
    token: string
}

// worker_limit: the free plan's 100,000 daily Worker requests are used up (error 1027).
export type MailErrorCode = ApiErrorCode | 'worker_limit' | 'unreachable'

export class MailError extends HttpError {
    readonly code: MailErrorCode

    constructor(input: { status: number; code: MailErrorCode; message: string }) {
        super(input)
        this.name = 'MailError'
        this.code = input.code
    }
}

async function fetchJson(url: string, init: RequestInit): Promise<unknown> {
    let response: Response
    let text: string
    let attempt = 0
    while (true) {
        response = await fetchOrOffline('The mail Worker', url, init)
        text = await response.text()
        // error 1042: a new Worker has not reached every Cloudflare server yet, and the request never ran
        if (response.status !== 404 || !text.includes('1042') || attempt >= 4) break
        attempt++
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
    }
    if (response.status === 204) return null
    let json: unknown
    try {
        json = JSON.parse(text)
    } catch {
        if (response.status === 429 && text.includes('1027')) {
            throw new MailError({
                status: 429,
                code: 'worker_limit',
                message: "The daily Worker requests of Cloudflare's Workers Free plan are used up",
            })
        }
        throw new MailError({
            status: response.status,
            code: 'unreachable',
            message: `The mail Worker did not answer (${response.status})`,
        })
    }
    if (!response.ok) {
        const failure = apiErrorSchema.safeParse(json)
        throw new MailError({
            status: response.status,
            code: failure.success ? failure.data.error.code : 'unreachable',
            message: failure.success
                ? failure.data.error.message
                : `The mail Worker did not answer (${response.status}): ${text.slice(0, 200)}`,
        })
    }
    return json
}

// userAgent: workers.dev turns away requests with a library's default (error 1010). A browser
// sends its own and cannot change it.
export function mailClient(userAgent: string | undefined) {
    const headers = (token: string | null, json: boolean) => ({
        accept: 'application/json',
        ...(userAgent ? { 'user-agent': userAgent } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(json ? { 'content-type': 'application/json' } : {}),
    })
    async function read<S extends z.ZodMiniType>(
        schema: S,
        url: string,
        options: { token: string | null; method?: string; body?: unknown }
    ): Promise<z.infer<S>> {
        const json = options.body !== undefined
        return schema.parse(
            await fetchJson(url, {
                method: options.method ?? 'GET',
                headers: headers(options.token, json),
                ...(json ? { body: JSON.stringify(options.body) } : {}),
            })
        )
    }
    return {
        health: (url: string) => read(healthSchema, `${url}/v1/health`, { token: null }),
        enroll: (url: string, secret: string, device: EnrollRequest) =>
            read(enrollResultSchema, `${url}/v1/devices`, {
                token: secret,
                method: 'POST',
                body: device,
            }),
        status: ({ url, token }: MailEndpoint) => read(statusSchema, `${url}/v1/status`, { token }),
        settings: ({ url, token }: MailEndpoint) =>
            read(settingsSchema, `${url}/v1/settings`, { token }),
        saveSettings: ({ url, token }: MailEndpoint, settings: Settings) =>
            read(settingsSchema, `${url}/v1/settings`, { token, method: 'PUT', body: settings }),
        me: ({ url, token }: MailEndpoint) => read(meSchema, `${url}/v1/me`, { token }),
        copies: async ({ url, token }: MailEndpoint) =>
            (await read(copyListSchema, `${url}/v1/copies`, { token })).copies,
        changeMailbox: ({ url, token }: MailEndpoint, patch: MailboxPatch) =>
            read(mailboxSettingsSchema, `${url}/v1/mailbox`, {
                token,
                method: 'PATCH',
                body: patch,
            }),
        eraseFiles: ({ url, token }: MailEndpoint) =>
            read(eraseFilesResultSchema, `${url}/v1/storage/erase`, { token, method: 'POST' }),
        makeCode: ({ url, token }: MailEndpoint) =>
            read(codeResultSchema, `${url}/v1/codes`, {
                token,
                method: 'POST',
                body: { kind: 'link' },
            }),
        devices: ({ url, token }: MailEndpoint) =>
            read(z.array(deviceSchema), `${url}/v1/devices`, { token }),
        removeDevice: async ({ url, token }: MailEndpoint, id: DeviceId) => {
            await fetchJson(`${url}/v1/devices/${id}`, {
                method: 'DELETE',
                headers: headers(token, false),
            })
        },
    }
}

export type MailClient = ReturnType<typeof mailClient>
