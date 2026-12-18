import {
    MAX_ATTACHMENTS,
    MAX_DRAFTS,
    MAX_LABELS,
    MAX_MESSAGE_BYTES,
    MAX_RECIPIENTS,
    MAX_WEBHOOKS,
    SIGNATURE_LINE,
} from '@flaremail/worker/contract'
import { MAX_CONDITIONS, PLACES, SPANS, STATES } from '@flaremail/worker/search'
import { PERMISSIONS } from '@flaremail/worker/setup/cloudflare/permissions'
import { STEPS } from '@flaremail/worker/setup/model'
import { FREE } from '@flaremail/worker/setup/usage'
import { SHORTCUTS } from '../../mail/src/mail/shortcuts.ts'

export const count = (value: number) => value.toLocaleString('en-US')

// 10e9 bytes is 10 GB, as Cloudflare counts storage
const gigabytes = (bytes: number) => `${count(bytes / 1e9)} GB`

const megabytes = (bytes: number) => `${count(bytes / 1024 / 1024)} MB`

export const FREE_PLAN = {
    requests: count(FREE.workerRequests),
    rowsWritten: count(FREE.rowsWritten),
    rowsRead: count(FREE.rowsRead),
    database: gigabytes(FREE.dbBytes),
    files: gigabytes(FREE.r2Bytes),
}

export const LIMITS = {
    files: count(MAX_ATTACHMENTS),
    message: megabytes(MAX_MESSAGE_BYTES),
    recipients: count(MAX_RECIPIENTS),
    labels: count(MAX_LABELS),
    drafts: count(MAX_DRAFTS),
    webhooks: count(MAX_WEBHOOKS),
    conditions: count(MAX_CONDITIONS),
}

export { PERMISSIONS, PLACES, SHORTCUTS, SIGNATURE_LINE, SPANS, STATES, STEPS }
