export class HttpError extends Error {
    status;
    retryAfterSeconds;
    constructor({ status, message, retryAfterSeconds, }) {
        super(message);
        this.name = 'HttpError';
        this.status = status;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}
export class OfflineError extends Error {
    constructor(host) {
        super(`${host} cannot be reached. Check the internet connection.`);
        this.name = 'OfflineError';
    }
}
// fetch rejects only when no answer came, and each platform words that differently
export async function fetchOrOffline(host, url, init) {
    try {
        return await fetch(url, init);
    }
    catch {
        throw new OfflineError(host);
    }
}
