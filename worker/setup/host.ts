import type { EnrollRequest, Health } from '../shared/contract.ts'
import type { AccountId } from './cloudflare/api.ts'
import type { CloudflareTransport } from './cloudflare/request.ts'
import { type MailClient, mailClient } from './mail.ts'
import type { SetupChoices, SetupWait } from './model.ts'

export interface SetupHost {
    cloudflare: CloudflareTransport
    choices: {
        get: () => SetupChoices
        update: (patch: Partial<SetupChoices>) => void
    }
    device: {
        read: () => Promise<string | null>
        save: (token: string, url: string) => Promise<void>
    }
    deviceInfo: EnrollRequest
    release: { worker: number; web: string | null }
    uploadWorker: (upload: {
        accountId: AccountId
        name: string
        bucket: string
        firstInstall: boolean
    }) => Promise<void>
    workerUrl?: (worker: { name: string; subdomain: string }) => string
    // React Native has no Web Crypto
    randomBytes: (length: number) => Uint8Array
    sha256Hex: (text: string) => Promise<string>
    // for the mail Worker: workers.dev turns away a library's default (error 1010)
    userAgent?: string
    health?: (url: string) => Promise<Health>
    runner?: (run: () => Promise<void>) => Promise<void>
}

export interface SetupContext {
    host: SetupHost
    cf: CloudflareTransport
    mail: MailClient
    waiting: (wait: SetupWait | null) => void
}

export function contextOf(host: SetupHost, waiting: SetupContext['waiting'] = () => undefined) {
    const mail = mailClient(host.userAgent)
    return {
        host,
        cf: host.cloudflare,
        mail: { ...mail, health: host.health ?? mail.health },
        waiting,
    }
}

const BASE64_PADDING = /[=]+$/u

export function randomToken(host: SetupHost, byteLength = 32) {
    return btoa(String.fromCharCode(...host.randomBytes(byteLength)))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(BASE64_PADDING, '')
}

export const workerUrlOf = (host: SetupHost, worker: { name: string; subdomain: string }) =>
    host.workerUrl?.(worker) ?? `https://${worker.name}.${worker.subdomain}.workers.dev`
