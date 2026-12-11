import * as z from 'zod/mini'
import { ownersOnly } from '../src/api.ts'
import worker, { Mailbox as MailboxBase } from '../src/index.ts'

const faultsSchema = z.object({
    failWritesPrefix: z.nullable(z.string()),
    holdReadsPrefix: z.nullable(z.string()),
    failReadsPrefix: z._default(z.nullable(z.string()), null),
})
type Faults = z.infer<typeof faultsSchema> & { held: number }

const clockSchema = z.object({ at: z.nullable(z.number()) })
const ownClock = Date.now

function matches(prefix: string | null, key: string) {
    return prefix !== null && key.startsWith(prefix)
}

function replayBucket(bucket: R2Bucket, faults: Faults): R2Bucket {
    const put = (...args: Parameters<R2Bucket['put']>) =>
        matches(faults.failWritesPrefix, args[0])
            ? Promise.reject(new Error('R2 refused the write, as the replay asked'))
            : bucket.put(...args)
    const get = async (...args: Parameters<R2Bucket['get']>) => {
        if (matches(faults.failReadsPrefix, args[0])) {
            throw new Error('R2 refused the read, as the replay asked')
        }
        if (matches(faults.holdReadsPrefix, args[0])) {
            faults.held += 1
            while (matches(faults.holdReadsPrefix, args[0])) await scheduler.wait(50)
            faults.held -= 1
        }
        return bucket.get(...args)
    }
    return new Proxy(bucket, {
        get: (target, property) => {
            if (property === 'put') return put
            if (property === 'get') return get
            const value: unknown = Reflect.get(target, property)
            return typeof value === 'function' ? value.bind(target) : value
        },
    })
}

export class Mailbox extends MailboxBase {
    private readonly faults: Faults

    constructor(ctx: DurableObjectState, env: Env) {
        const faults: Faults = {
            failWritesPrefix: null,
            holdReadsPrefix: null,
            failReadsPrefix: null,
            held: 0,
        }
        super(ctx, { ...env, BLOBS: replayBucket(env.BLOBS, faults) })
        this.faults = faults
    }

    override async fetch(request: Request) {
        const url = new URL(request.url)
        switch (url.pathname) {
            case '/replay/faults':
                if (request.method === 'POST') {
                    Object.assign(this.faults, faultsSchema.parse(await request.json()))
                }
                return Response.json({ held: this.faults.held })
            case '/replay/clock': {
                const { at } = clockSchema.parse(await request.json())
                Date.now = at === null ? ownClock : () => at
                return new Response(null, { status: 204 })
            }
            case '/replay/alarm':
                if (request.method === 'GET') {
                    return Response.json({ at: await this.ctx.storage.getAlarm() })
                }
                await this.alarm()
                return new Response(null, { status: 204 })
            case '/replay/stored': {
                const object = await this.env.BLOBS.head(url.searchParams.get('key') ?? '')
                return Response.json({ stored: object !== null })
            }
            case '/replay/files': {
                const listed = await this.env.BLOBS.list({
                    prefix: url.searchParams.get('prefix') ?? '',
                })
                return Response.json({ keys: listed.objects.map((object) => object.key) })
            }
            case '/replay/owners':
                return Response.json({
                    routes: this.api.routes
                        .filter((route) => route.handler === ownersOnly)
                        .map(({ method, path }) => ({ method, path })),
                })
            default:
                return super.fetch(request)
        }
    }
}

export default {
    ...worker,
    fetch(request, env) {
        if (new URL(request.url).pathname.startsWith('/replay/')) {
            return env.MAILBOX.getByName('mailbox').fetch(request)
        }
        return worker.fetch(request, env)
    },
} satisfies ExportedHandler<Env>
