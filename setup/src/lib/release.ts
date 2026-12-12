import { fetchOrOffline } from '@flaremail/worker/setup/http'
import * as z from 'zod/mini'

export const RELEASE_PATH = '/release'

export const RELEASE_ID = /^[0-9a-f]{16}$/u

const releaseFileSchema = z.object({
    path: z.string(),
    hash: z.string().check(z.regex(/^[0-9a-f]{32}$/u)),
    size: z.number(),
    type: z.string(),
})

export const releaseSchema = z.object({
    id: z.string().check(z.regex(RELEASE_ID)),
    worker: z.number(),
    files: z.array(releaseFileSchema),
    headers: z.string(),
})

export type ReleaseFile = z.infer<typeof releaseFileSchema>
export type Release = z.infer<typeof releaseSchema>

const SERVICE = 'The setup service'
const BASE64_CHUNK = 0x80_00

export function base64Of(bytes: Uint8Array) {
    let text = ''
    for (let start = 0; start < bytes.length; start += BASE64_CHUNK) {
        text += String.fromCharCode(...bytes.subarray(start, start + BASE64_CHUNK))
    }
    return btoa(text)
}

// As in Cloudflare's example for uploads: the extension keeps two types of one content apart
export async function fileHash(bytes: Uint8Array, path: string) {
    const name = path.slice(path.lastIndexOf('/') + 1)
    const dot = name.lastIndexOf('.')
    const extension = dot > 0 ? name.slice(dot + 1) : ''
    const input = new TextEncoder().encode(base64Of(bytes) + extension)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
    return [...digest]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 32)
}

let loading: Promise<Release> | null = null

export function loadRelease() {
    loading ??= fetchOrOffline(SERVICE, `${RELEASE_PATH}/release.json`, {})
        .then((response) => response.json())
        .then((json: unknown) => releaseSchema.parse(json))
        .catch((error: unknown) => {
            loading = null
            throw error
        })
    return loading
}

export class ReleaseChangedError extends Error {
    constructor() {
        super('The setup app was updated while this page was open. Try again.')
        this.name = 'ReleaseChangedError'
    }
}

function releaseChanged() {
    loading = null
    return new ReleaseChangedError()
}

export async function releaseFileBytes(file: ReleaseFile) {
    const response = await fetchOrOffline(SERVICE, `${RELEASE_PATH}/${file.hash}`, {})
    if (!response.ok) throw releaseChanged()
    const bytes = new Uint8Array(await response.arrayBuffer())
    if ((await fileHash(bytes, file.path)) !== file.hash) throw releaseChanged()
    return bytes
}
