const encoder = new TextEncoder()
const keys = new Map<string, Promise<CryptoKey>>()
const PADDING = /[=]+$/u
const BEARER = /^Bearer\s+(\S+)$/iu

function hmacKey(secret: string) {
    const cached = keys.get(secret)
    if (cached) return cached
    const key = crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign', 'verify']
    )
    keys.set(secret, key)
    return key
}

function toBase64Url(bytes: Uint8Array) {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(PADDING, '')
}

function fromBase64Url(value: string) {
    try {
        const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
        return Uint8Array.from(binary, (char) => char.charCodeAt(0))
    } catch {
        return null
    }
}

async function sign(secret: string, message: string) {
    const signature = await crypto.subtle.sign(
        'HMAC',
        await hmacKey(secret),
        encoder.encode(message)
    )
    return toBase64Url(new Uint8Array(signature))
}

async function verify(secret: string, message: string, signature: string) {
    const bytes = fromBase64Url(signature)
    if (!bytes) return false
    return crypto.subtle.verify('HMAC', await hmacKey(secret), bytes, encoder.encode(message))
}

export function randomToken(byteLength = 16) {
    return toBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)))
}

export async function sha256Hex(value: string | Uint8Array) {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function sameSecret(a: string, b: string) {
    const [digestA, digestB] = await Promise.all([
        crypto.subtle.digest('SHA-256', encoder.encode(a)),
        crypto.subtle.digest('SHA-256', encoder.encode(b)),
    ])
    return crypto.subtle.timingSafeEqual(digestA, digestB)
}

export async function hmacSalt(secret: string, message: string) {
    const signature = await crypto.subtle.sign(
        'HMAC',
        await hmacKey(secret),
        encoder.encode(message)
    )
    return toBase64Url(new Uint8Array(signature).slice(0, 16))
}

export function bearerToken(header: string | null) {
    return header?.match(BEARER)?.[1] ?? null
}

export async function deviceToken(secret: string, deviceId: string) {
    return `${deviceId}.${await sign(secret, `device:${deviceId}`)}`
}

export async function deviceIdFromToken(secret: string, token: string | null) {
    const dot = token?.indexOf('.') ?? -1
    if (!token || dot < 1) return null
    const deviceId = token.slice(0, dot)
    const valid = await verify(secret, `device:${deviceId}`, token.slice(dot + 1))
    return valid ? deviceId : null
}

const FILES_PREFIX = '/v1/files/'
const NEVER_EXPIRES = 0

export async function signedFilePath(
    secret: string,
    key: string,
    expiresAtSeconds = NEVER_EXPIRES
) {
    const signature = await sign(secret, `file:${key}:${expiresAtSeconds}`)
    return `${FILES_PREFIX}${key}?exp=${expiresAtSeconds}&sig=${signature}`
}

export async function fileKeyFromUrl(secret: string, url: URL) {
    if (!url.pathname.startsWith(FILES_PREFIX)) return null
    const key = url.pathname.slice(FILES_PREFIX.length)
    const expiresAtSeconds = Number(url.searchParams.get('exp'))
    const signature = url.searchParams.get('sig')
    if (!key || !signature || !Number.isSafeInteger(expiresAtSeconds)) return null
    if (expiresAtSeconds !== NEVER_EXPIRES && expiresAtSeconds * 1000 < Date.now()) return null
    const valid = await verify(secret, `file:${key}:${expiresAtSeconds}`, signature)
    return valid ? key : null
}

export async function signedProxyPath(secret: string, remoteUrl: string) {
    const signature = await sign(secret, `proxy:${remoteUrl}`)
    return `/v1/proxy?url=${encodeURIComponent(remoteUrl)}&sig=${signature}`
}

export async function remoteUrlFromProxy(secret: string, url: URL) {
    const remoteUrl = url.searchParams.get('url')
    const signature = url.searchParams.get('sig')
    if (!remoteUrl || !signature) return null
    const valid = await verify(secret, `proxy:${remoteUrl}`, signature)
    return valid ? remoteUrl : null
}
