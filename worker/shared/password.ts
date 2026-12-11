import { PASSWORD_ROUNDS } from './contract.ts'

const SALT_BYTES = 16
const KEY_BITS = 256
const PADDING = /[=]+$/u

function toBase64Url(bytes: Uint8Array) {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(PADDING, '')
}

function fromBase64Url(text: string) {
    const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

// Unicode can write one password in more than one way, and NFKC makes them one
export async function passwordKey({
    password,
    salt,
    rounds,
}: {
    password: string
    salt: string
    rounds: number
}) {
    const material = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password.normalize('NFKC')),
        'PBKDF2',
        false,
        ['deriveBits']
    )
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64Url(salt), iterations: rounds },
        material,
        KEY_BITS
    )
    return toBase64Url(new Uint8Array(bits))
}

export async function newPassword(password: string) {
    const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(SALT_BYTES)))
    return {
        salt,
        rounds: PASSWORD_ROUNDS,
        key: await passwordKey({ password, salt, rounds: PASSWORD_ROUNDS }),
    }
}
