import type { AccountUsage, WorkersPlan } from './cloudflare/api.ts'

export const FREE = {
    r2Bytes: 10e9,
    dbBytes: 5e9,
    workerRequests: 100_000,
    rowsRead: 5_000_000,
    rowsWritten: 100_000,
} as const

export const WARN_AT = 0.8

// Cloudflare's daily counts start again at 00:00 UTC
export function nextReset(now: Date) {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
}

type Storage = { r2Bytes: number; dbBytes: number }

export function storageOf(account: Storage | undefined, mailbox: Storage | undefined) {
    if (!account) return mailbox
    return {
        r2Bytes: Math.max(account.r2Bytes, mailbox?.r2Bytes ?? 0),
        dbBytes: Math.max(account.dbBytes, mailbox?.dbBytes ?? 0),
    }
}

export type UsageAlert =
    | { kind: 'workerLimit' }
    | { kind: 'rowsWritten' }
    | { kind: 'rowsRead' }
    | { kind: 'databaseFull'; bytes: number }
    | { kind: 'filesFull'; bytes: number }
    | { kind: 'requests' }
    | { kind: 'storageWarning'; percent: number }

export function usageAlert(input: {
    workerLimit: boolean
    account: AccountUsage | undefined
    mailbox: Storage | undefined
    plan: WorkersPlan | undefined
}): UsageAlert | null {
    const { account } = input
    // Workers Paid has no daily limits, and bills a larger database instead of refusing it
    const free = input.plan !== 'paid'
    if (input.workerLimit) return { kind: 'workerLimit' }
    if (free && account && account.rowsWritten >= FREE.rowsWritten) return { kind: 'rowsWritten' }
    if (free && account && account.rowsRead >= FREE.rowsRead) return { kind: 'rowsRead' }
    const storage = storageOf(account, input.mailbox)
    if (!storage) return null
    if (free && storage.dbBytes >= FREE.dbBytes) {
        return { kind: 'databaseFull', bytes: storage.dbBytes }
    }
    // R2's free storage is the same on both plans
    if (storage.r2Bytes >= FREE.r2Bytes) return { kind: 'filesFull', bytes: storage.r2Bytes }
    // Cloudflare does not always refuse requests when its count passes the limit
    if (free && account && account.workerRequests >= FREE.workerRequests) {
        return { kind: 'requests' }
    }
    const used = Math.max(storage.r2Bytes / FREE.r2Bytes, free ? storage.dbBytes / FREE.dbBytes : 0)
    return used >= WARN_AT ? { kind: 'storageWarning', percent: Math.floor(used * 100) } : null
}

export interface UsageText {
    level: 'warning' | 'full'
    title: string
    text: string
    freeUp: boolean
}

export function resetTime(now: Date) {
    return nextReset(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`

export function usageText(alert: UsageAlert, now: Date): UsageText {
    const reset = `after ${resetTime(now)}, when Cloudflare's daily count starts again`
    const limit = "Cloudflare's daily limit is reached"
    switch (alert.kind) {
        case 'workerLimit':
            return {
                level: 'full',
                title: limit,
                text: `Today's Worker requests are used up. This is a daily limit of Cloudflare's Workers Free plan. New mail is delayed, and the app works again ${reset}.`,
                freeUp: false,
            }
        case 'rowsWritten':
            return {
                level: 'full',
                title: limit,
                text: `The mailbox database cannot store more today. This is a daily limit of Cloudflare's Workers Free plan. New mail is delayed until ${reset}.`,
                freeUp: false,
            }
        case 'rowsRead':
            return {
                level: 'full',
                title: limit,
                text: `The mailbox database cannot be read more today. This is a daily limit of Cloudflare's Workers Free plan. The app works again ${reset}.`,
                freeUp: false,
            }
        case 'databaseFull':
            return {
                level: 'full',
                title: 'The mailbox is full',
                text: `Mailbox databases in your Cloudflare account use ${gigabytes(alert.bytes)} of the 5 GB that Cloudflare's Workers Free plan includes. New mail is delayed, and finally bounced. Delete mail or empty the trash to make room.`,
                freeUp: true,
            }
        case 'filesFull':
            return {
                level: 'full',
                title: "Cloudflare's free storage is used up",
                text: `Files in your Cloudflare account use ${gigabytes(alert.bytes)} of the 10 GB that Cloudflare R2 stores for free on every plan. Cloudflare bills the storage above that. Delete mail with large attachments to stay within the free 10 GB.`,
                freeUp: true,
            }
        case 'requests':
            return {
                level: 'warning',
                title: 'New mail can be delayed',
                text: `Today's Worker requests are over the daily limit of Cloudflare's Workers Free plan. If Cloudflare starts to refuse requests, new mail is delayed until ${reset}.`,
                freeUp: false,
            }
        case 'storageWarning':
            return {
                level: 'warning',
                title: `${alert.percent}% of Cloudflare's free storage is used`,
                text: 'Delete mail with large attachments, or empty the trash, to stay within the free storage.',
                freeUp: true,
            }
        default: {
            const exhaustive: never = alert
            return exhaustive
        }
    }
}
