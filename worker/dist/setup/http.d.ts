export declare class HttpError extends Error {
    readonly status: number;
    readonly retryAfterSeconds: number | undefined;
    constructor({ status, message, retryAfterSeconds, }: {
        status: number;
        message: string;
        retryAfterSeconds?: number;
    });
}
export declare class OfflineError extends Error {
    constructor(host: string);
}
export declare function fetchOrOffline(host: string, url: string, init: RequestInit): Promise<Response>;
