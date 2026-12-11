import { DurableObject } from 'cloudflare:workers'
import { type Settings, settingsSchema } from '../shared/contract.ts'
import { isListed, readMailbox } from './addresses.ts'
import { createApi } from './api.ts'
import { deleteOldCodes } from './codes.ts'
import { type Copy, copyFor, recordCopy, refusedCopies } from './copies.ts'
import { addToCounter, migrate, queueDeletions, readCounter, setCounter } from './db.ts'
import { DRAFT_UPLOADS } from './drafts.ts'
import { normalizeAddress } from './mime.ts'
import { deleteOldFailures } from './passwords.ts'
import { nextReadAt, processNext } from './process.ts'
import { notifyNewMail } from './push.ts'
import { alreadyReceived, type Ingest, receive } from './receive.ts'
import { purgeOldTrash } from './threads.ts'
import { deliverDue, nextDeliveryAt, retrySchedule } from './webhooks.ts'
import { flushWrites } from './writes.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const WORK_BUDGET_MS = 20_000
const STUCK_RETRY_MS = 60_000
export type Delivery =
    | { kind: 'kept'; copy: Copy | null }
    | { kind: 'forwarded'; copy: Copy }
    | { kind: 'refused' }

const DEFAULT_SETTINGS: Settings = {
    signatures: {},
    names: {},
    forwardCopies: {},
    replacedRules: {},
    addresses: [],
}

export class Mailbox extends DurableObject<Env> {
    protected readonly api: ReturnType<typeof createApi>
    private settingsCache: Settings | null = null

    constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env)
        migrate(ctx.storage)
        this.api = createApi({
            storage: ctx.storage,
            env,
            settings: {
                read: () => this.readSettings(),
                write: (settings) => this.writeSettings(settings),
            },
            wake: () => this.wake(),
        })
    }

    override fetch(request: Request) {
        return this.api.fetch(request)
    }

    async receive(input: Ingest): Promise<Delivery> {
        const { sql } = this.ctx.storage
        const listed = isListed(sql, input.envelopeTo)
        const to = copyFor(this.readSettings(), normalizeAddress(input.envelopeTo), listed)
        const copy = to ? { to, refused: refusedCopies(sql).has(to) } : null
        const refuse =
            !listed &&
            readMailbox(sql).otherMail === 'refuse' &&
            !alreadyReceived(sql, input.dedupeKey)
        if (refuse) return copy ? { kind: 'forwarded', copy } : { kind: 'refused' }
        const stored = this.ctx.storage.transactionSync(() => receive(sql, input, Date.now()))
        await this.wake()
        return { kind: 'kept', copy: stored ? copy : null }
    }

    noteCopy(to: string, forwarded: boolean) {
        recordCopy(this.ctx.storage.sql, to, forwarded, Date.now())
    }

    override async alarm() {
        const deadline = Date.now() + WORK_BUDGET_MS
        while (Date.now() < deadline) {
            const pass = await processNext({
                storage: this.ctx.storage,
                blobs: this.env.BLOBS,
                signingKey: this.env.SIGNING_KEY,
            })
            if (pass.kind === 'idle') break
            if (pass.kind === 'done') await this.notifyBestEffort(pass.messageId)
        }
        const flushed =
            (await flushWrites(this.ctx.storage.sql, this.env.BLOBS)) +
            (await this.flushDeletions())
        const moreDue = await deliverDue(this.ctx.storage.sql, {
            now: Date.now(),
            retrySeconds: retrySchedule(this.env.WEBHOOK_RETRY_SECONDS),
        })
        this.housekeepIfDue(Date.now())
        await this.scheduleNext({ flushed: flushed > 0, deliveriesDue: moreDue })
    }

    private async notifyBestEffort(messageId: number) {
        try {
            await notifyNewMail(this.ctx.storage.sql, messageId, this.env.PUSH_URL)
        } catch {}
    }

    private async wake() {
        await this.ctx.storage.setAlarm(Date.now())
    }

    private async flushDeletions() {
        const { sql } = this.ctx.storage
        const keys = sql
            .exec<{ r2_key: string }>('SELECT r2_key FROM deletions LIMIT 1000')
            .toArray()
            .map((row) => row.r2_key)
        if (keys.length === 0) return 0
        await this.env.BLOBS.delete(keys)
        sql.exec(
            'DELETE FROM deletions WHERE r2_key IN (SELECT value FROM json_each(?))',
            JSON.stringify(keys)
        )
        return keys.length
    }

    private housekeepIfDue(now: number) {
        const { sql } = this.ctx.storage
        if (now - readCounter(sql, 'housekept_at') < DAY_MS) return
        let purged: number
        do {
            purged = this.ctx.storage.transactionSync(() => purgeOldTrash(sql, now))
        } while (purged > 0)
        this.ctx.storage.transactionSync(() => {
            const stale = `created_at < ? AND id NOT IN (${DRAFT_UPLOADS})`
            const staleUploads = sql
                .exec<{ id: string; size: number }>(
                    `SELECT id, size FROM uploads WHERE ${stale}`,
                    now - DAY_MS
                )
                .toArray()
            queueDeletions(
                sql,
                staleUploads.map((upload) => `upload/${upload.id}`)
            )
            sql.exec(`DELETE FROM uploads WHERE ${stale}`, now - DAY_MS)
            addToCounter(
                sql,
                'r2_bytes',
                -staleUploads.reduce((sum, upload) => sum + upload.size, 0)
            )
            sql.exec('DELETE FROM outbox WHERE updated_at < ?', now - 7 * DAY_MS)
            deleteOldCodes(sql, now)
            deleteOldFailures(sql, now)
            setCounter(sql, 'housekept_at', now)
        })
    }

    private async scheduleNext(input: { flushed: boolean; deliveriesDue: boolean }) {
        const { sql } = this.ctx.storage
        const now = Date.now()
        const times = [readCounter(sql, 'housekept_at') + DAY_MS]
        const reading = nextReadAt(sql)
        if (reading !== null) times.push(reading)
        const { queued } = sql
            .exec<{ queued: number }>(
                'SELECT EXISTS (SELECT 1 FROM writes) OR EXISTS (SELECT 1 FROM deletions) AS queued'
            )
            .one()
        if (queued === 1) times.push(now + (input.flushed ? 0 : STUCK_RETRY_MS))
        const delivery = input.deliveriesDue ? now : nextDeliveryAt(sql)
        if (delivery !== null) times.push(delivery)
        await this.ctx.storage.setAlarm(Math.max(Math.min(...times), now))
    }

    private readSettings() {
        if (this.settingsCache) return this.settingsCache
        const [row] = this.ctx.storage.sql
            .exec<{ value: string }>("SELECT value FROM settings WHERE key = 'app'")
            .toArray()
        const parsed = row ? settingsSchema.safeParse(JSON.parse(row.value)) : null
        this.settingsCache = parsed?.success ? parsed.data : DEFAULT_SETTINGS
        return this.settingsCache
    }

    private writeSettings(settings: Settings) {
        this.ctx.storage.sql.exec(
            "INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            JSON.stringify(settings)
        )
        this.settingsCache = settings
    }
}
