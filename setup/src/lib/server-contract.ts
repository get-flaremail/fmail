import { PARAMS } from '@flaremail/worker/setup/cloudflare/routes'
import * as z from 'zod/mini'
import { RELEASE_ID } from './release.ts'

const exactly = (pattern: string) => z.string().check(z.regex(new RegExp(`^(?:${pattern})$`, 'u')))

export const TOKEN_PATTERN = /^[\w-]{20,256}$/u

export const UPLOAD_TOKEN_PATTERN = /^[\w.-]{20,4096}$/u
export const UPLOAD_TOKEN_HEADER = 'x-upload-token'

export const sessionRequestSchema = z.object({
    token: z.string().check(z.trim(), z.regex(TOKEN_PATTERN)),
})

export const sessionSchema = z.object({ connected: z.boolean() })

const HEADERS_LIMIT = 16_384

export const deployRequestSchema = z.object({
    accountId: exactly(PARAMS.account),
    name: exactly(PARAMS.worker),
    bucket: exactly(PARAMS.bucket),
    firstInstall: z.boolean(),
    files: z.string().check(z.regex(UPLOAD_TOKEN_PATTERN)),
    release: z.string().check(z.regex(RELEASE_ID)),
    headers: z.string().check(z.maxLength(HEADERS_LIMIT)),
})

// Reads of the route table in one request: the free plan allows 50 calls to other servers in one
export const MAX_BATCH = 30

export const batchRequestSchema = z.object({
    paths: z.array(z.string().check(z.maxLength(2000))).check(z.maxLength(MAX_BATCH)),
})

export const batchAnswerSchema = z.object({
    answers: z.array(z.object({ status: z.number(), body: z.string() })),
})

export const workerHealthSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ok'), version: z.number(), web: z.nullable(z.string()) }),
    z.object({ kind: z.literal('limit') }),
    z.object({ kind: z.literal('notServed') }),
    z.object({ kind: z.literal('failed'), status: z.number() }),
])

export const serverErrorSchema = z.object({
    error: z.object({
        code: z.enum(['forbidden', 'token_missing', 'invalid_request', 'not_allowed']),
        message: z.string(),
    }),
})

export type BatchAnswer = z.infer<typeof batchAnswerSchema>
export type DeployRequest = z.infer<typeof deployRequestSchema>
export type WorkerHealth = z.infer<typeof workerHealthSchema>
export type ServerError = z.infer<typeof serverErrorSchema>
