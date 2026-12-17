import * as z from 'zod/mini';
import { HttpError, OfflineError } from "../http.js";
import { requestOf } from "./routes.js";
export const CODES = {
    authentication: 10_000,
    workerMissing: 10_007,
    bucketMissing: 10_006,
    r2Disabled: 10_042,
    otherMailProvider: 2008,
    destinationTooNew: 2032,
};
// R2 that is off answers 403 with 10042
const OWN_MEANING = new Set([
    CODES.workerMissing,
    CODES.bucketMissing,
    CODES.r2Disabled,
    CODES.otherMailProvider,
    CODES.destinationTooNew,
]);
export class TokenMissingError extends Error {
    constructor() {
        super('No Cloudflare API token is stored');
        this.name = 'TokenMissingError';
    }
}
// The server that passes the calls on has used up its requests for the day (Cloudflare's error 1027)
export class ServiceLimitError extends Error {
    constructor() {
        super('The setup service has used up its requests for today');
        this.name = 'ServiceLimitError';
    }
}
export class CloudflareError extends HttpError {
    codes;
    constructor(input) {
        super(input);
        this.name = 'CloudflareError';
        this.codes = input.codes;
    }
    has(code) {
        return this.codes.includes(code);
    }
    // missing permissions answer 403, or 10000 with a 400, unless a code says what it is
    get isPermissionError() {
        if (this.codes.some((code) => OWN_MEANING.has(code)))
            return false;
        return this.status === 403 || this.has(CODES.authentication);
    }
}
const envelopeSchema = z.object({
    success: z.boolean(),
    // null in some answers without an error, such as the list of Workers domains
    errors: z.nullable(z.array(z.object({ code: z.number(), message: z.string() }))),
    result: z.unknown(),
    // some lists give no total_pages
    result_info: z.optional(z.nullable(z.object({
        per_page: z.optional(z.number()),
        total_count: z.optional(z.number()),
        total_pages: z.optional(z.number()),
    }))),
});
const MAX_RATE_LIMIT_WAIT = 30;
function retryAfter(response) {
    const value = Number(response.headers.get('retry-after'));
    return Number.isFinite(value) && value > 0 ? value : undefined;
}
async function attempt(cf, path, init) {
    try {
        return await cf.fetch(path, init);
    }
    catch (error) {
        if (error instanceof TokenMissingError || error instanceof ServiceLimitError)
            throw error;
        throw new OfflineError('Cloudflare');
    }
}
async function send(cf, path, init) {
    const response = await attempt(cf, path, init);
    const wait = retryAfter(response) ?? 5;
    if (response.status !== 429 || wait > MAX_RATE_LIMIT_WAIT)
        return response;
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    return attempt(cf, path, init);
}
async function unwrap(response) {
    // some deletes, such as detaching a Worker's domain, answer with no body
    if (response.status === 204)
        return { result: null };
    const text = await response.text();
    let json;
    try {
        json = JSON.parse(text);
    }
    catch {
        throw new CloudflareError({
            status: response.status,
            message: `Cloudflare answered with something that is not JSON (${response.status})`,
            codes: [],
            retryAfterSeconds: retryAfter(response),
        });
    }
    const envelope = envelopeSchema.safeParse(json);
    if (!envelope.success || !envelope.data.success || !response.ok) {
        const errors = (envelope.success ? envelope.data.errors : null) ?? [];
        throw new CloudflareError({
            status: response.status,
            message: errors.map((error) => error.message).join('; ') ||
                `Cloudflare error ${response.status}`,
            codes: errors.map((error) => error.code),
            retryAfterSeconds: retryAfter(response),
        });
    }
    return envelope.data;
}
function withQuery(path, query) {
    if (!query)
        return path;
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(query))
        search.set(name, String(value));
    return `${path}?${search}`;
}
export async function cloudflare(cf, name, schema, options) {
    const { method, path } = requestOf(name, options.params);
    const response = await send(cf, withQuery(path, options.query), {
        method,
        ...(options.body === undefined
            ? {}
            : {
                body: JSON.stringify(options.body),
                headers: { 'content-type': 'application/json' },
            }),
    });
    return schema.parse((await unwrap(response)).result);
}
export async function cloudflareList(cf, name, itemSchema, options) {
    const { method, path } = requestOf(name, options.params);
    const items = [];
    for (let page = 1;; page++) {
        const query = { ...options.query, per_page: options.perPage, page };
        // biome-ignore lint/performance/noAwaitInLoops: each page says whether another one follows
        const answer = await unwrap(await send(cf, withQuery(path, query), { method }));
        const result = z.array(itemSchema).parse(answer.result);
        items.push(...result);
        const info = answer.result_info;
        const perPage = info?.per_page ?? options.perPage;
        const pages = info?.total_pages ??
            (info?.total_count === undefined ? null : Math.ceil(info.total_count / perPage));
        if (pages === null ? result.length < perPage : page >= pages)
            return items;
    }
}
export async function cloudflareAnswer(response, schema) {
    return schema.parse((await unwrap(response)).result);
}
export async function cloudflareRaw(cf, schema, path, init) {
    return schema.parse((await unwrap(await send(cf, path, init))).result);
}
const graphqlSchema = z.object({
    data: z.optional(z.nullable(z.unknown())),
    errors: z.optional(z.nullable(z.array(z.object({
        message: z.string(),
        extensions: z.optional(z.object({ code: z.optional(z.string()) })),
    })))),
});
const NOT_AUTHORIZED = /not authorized/iu;
// The GraphQL Analytics API answers without the REST envelope. Its errors come with a 200, and a
// token without Account Analytics Read gets an authorization error.
export async function cloudflareGraphql(cf, schema, query, variables) {
    const { method, path } = requestOf('graphql', {});
    const response = await send(cf, path, {
        method,
        body: JSON.stringify({ query, variables }),
        headers: { 'content-type': 'application/json' },
    });
    let json;
    try {
        json = JSON.parse(await response.text());
    }
    catch {
        json = undefined;
    }
    const parsed = graphqlSchema.safeParse(json);
    const errors = parsed.success ? (parsed.data.errors ?? []) : [];
    if (response.ok && parsed.success && errors.length === 0) {
        return schema.parse(parsed.data.data);
    }
    const denied = errors.some((error) => error.extensions?.code === 'authz' || NOT_AUTHORIZED.test(error.message));
    throw new CloudflareError({
        status: denied ? 403 : response.status,
        message: errors.map((error) => error.message).join('; ') ||
            `Cloudflare error ${response.status}`,
        codes: [],
        retryAfterSeconds: retryAfter(response),
    });
}
export function isCloudflareError(error, code) {
    return error instanceof CloudflareError && (code === undefined || error.has(code));
}
