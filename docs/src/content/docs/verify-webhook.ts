// Checks that a request comes from your FlareMail mailbox,
// and returns the event that it holds.
// It runs in a Cloudflare Worker, and in Node.js 20 or later.
const TOLERANCE_SECONDS = 5 * 60

function bytesOf(base64: string) {
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

export async function verifyWebhook(request: Request, secret: string) {
    const id = request.headers.get('webhook-id')
    const timestamp = request.headers.get('webhook-timestamp')
    const signatures = request.headers.get('webhook-signature')
    if (!(id && timestamp && signatures)) {
        throw new Error('This is not a webhook request')
    }
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) {
        throw new Error('The request is too old')
    }
    const body = await request.text()
    const key = await crypto.subtle.importKey(
        'raw',
        bytesOf(secret.slice('whsec_'.length)),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['verify']
    )
    const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`)
    const matches = signatures.split(' ').map((signature) => {
        const [version, value] = signature.split(',')
        return version === 'v1' && value
            ? crypto.subtle.verify('HMAC', key, bytesOf(value), signed)
            : false
    })
    if (!(await Promise.all(matches)).includes(true)) {
        throw new Error('The signature does not match')
    }
    return JSON.parse(body)
}
