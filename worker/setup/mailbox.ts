import type { WorkerBinding } from './cloudflare/api.ts'

const CURRENT_NAMES = 'fmail-(?:[a-z0-9-]{1,30}-)?[a-z0-9]{10}'
const OLDER_NAMES = 'cloudflare-mail(?:-\\d+)?'

export const MAILBOX_NAME_PATTERN = `${CURRENT_NAMES}|${OLDER_NAMES}`

export const MAILBOX_NAME = new RegExp(`^(?:${MAILBOX_NAME_PATTERN})$`, 'u')

export function mailboxOf(workerName: string, settings: { bindings: WorkerBinding[] } | null) {
    const bindings = settings?.bindings ?? []
    const bucket = bindings.find(
        (binding) => binding.type === 'r2_bucket' && binding.name === 'BLOBS'
    )?.bucket_name
    const isMailbox =
        bindings.some(
            (binding) => binding.name === 'MAILBOX' && binding.class_name === 'Mailbox'
        ) && bindings.some((binding) => binding.type === 'send_email' && binding.name === 'EMAIL')
    return isMailbox && bucket ? { workerName, bucket } : null
}
