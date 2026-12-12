export class HttpError extends Error {
    readonly status: number
    readonly retryAfterSeconds: number | undefined

    constructor({
        status,
        message,
        retryAfterSeconds,
    }: {
        status: number
        message: string
        retryAfterSeconds?: number
    }) {
        super(message)
        this.name = 'HttpError'
        this.status = status
        this.retryAfterSeconds = retryAfterSeconds
    }
}

export class OfflineError extends Error {
    constructor(host: string) {
        super(`${host} cannot be reached. Check the internet connection.`)
        this.name = 'OfflineError'
    }
}

// fetch rejects only when no answer came, and each platform words that differently
export async function fetchOrOffline(host: string, url: string, init: RequestInit) {
    try {
        return await fetch(url, init)
    } catch {
        throw new OfflineError(host)
    }
}
