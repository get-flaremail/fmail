import type { SetupWait } from '@flaremail/worker/setup/model'

const time = (at: number) =>
    new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

export function waitText(wait: SetupWait) {
    switch (wait.kind) {
        case 'offline':
            return 'This browser is offline. Setup goes on when it is back.'
        case 'rateLimited':
            return 'Cloudflare asks setup to slow down. It goes on in a minute.'
        case 'workerLimit':
            return `Your Workers' requests for today are used up. Setup goes on after ${time(wait.resetsAt)}.`
        case 'serviceLimit':
            return `The setup service has used up its requests for today. It works again at ${time(wait.resetsAt)}.`
        case 'workerStarting':
            return 'Waiting for the mail Worker to start…'
        case 'routingStarting':
            return `Turning on Email Routing for ${wait.domain}…`
        case 'bucketNameBlocked':
            return `Cloudflare frees the name of the storage at ${time(wait.until)}…`
        default: {
            const exhaustive: never = wait
            return exhaustive
        }
    }
}
