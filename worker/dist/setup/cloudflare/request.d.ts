import * as z from 'zod/mini';
import { HttpError } from '../http.ts';
import { type RouteName, type RouteParams } from './routes.ts';
export declare const CODES: {
    readonly authentication: 10000;
    readonly workerMissing: 10007;
    readonly bucketMissing: 10006;
    readonly r2Disabled: 10042;
    readonly otherMailProvider: 2008;
    readonly destinationTooNew: 2032;
};
export interface CloudflareTransport {
    fetch: (path: string, init: RequestInit) => Promise<Response>;
}
export declare class TokenMissingError extends Error {
    constructor();
}
export declare class ServiceLimitError extends Error {
    constructor();
}
export declare class CloudflareError extends HttpError {
    readonly codes: readonly number[];
    constructor(input: {
        status: number;
        message: string;
        codes: number[];
        retryAfterSeconds?: number;
    });
    has(code: number): boolean;
    get isPermissionError(): boolean;
}
export type Query = Record<string, string | number>;
export declare function cloudflare<Name extends RouteName, S extends z.ZodMiniType>(cf: CloudflareTransport, name: Name, schema: S, options: {
    params: RouteParams<Name>;
    query?: Query;
    body?: unknown;
}): Promise<z.infer<S>>;
export declare function cloudflareList<Name extends RouteName, S extends z.ZodMiniType>(cf: CloudflareTransport, name: Name, itemSchema: S, options: {
    params: RouteParams<Name>;
    query?: Query;
    perPage: number;
}): Promise<z.infer<S>[]>;
export declare function cloudflareAnswer<S extends z.ZodMiniType>(response: Response, schema: S): Promise<z.infer<S>>;
export declare function cloudflareRaw<S extends z.ZodMiniType>(cf: CloudflareTransport, schema: S, path: string, init: RequestInit): Promise<z.infer<S>>;
export declare function cloudflareGraphql<S extends z.ZodMiniType>(cf: CloudflareTransport, schema: S, query: string, variables: Record<string, unknown>): Promise<z.infer<S>>;
export declare function isCloudflareError(error: unknown, code?: number): error is CloudflareError;
