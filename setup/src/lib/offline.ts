export const WORKERS_DEV_PORT = 8801

const ADDRESS = /^(?<name>[a-z0-9-]+)\.(?<subdomain>[a-z0-9-]+)\.localhost(?::\d+)?$/u

export const offlineUrl = (worker: { name: string; subdomain: string }) =>
    `http://${worker.name}.${worker.subdomain}.localhost:${WORKERS_DEV_PORT}`

export function offlineWorkerOf(host: string) {
    const match = host.match(ADDRESS)?.groups
    return match?.name && match.subdomain ? { name: match.name, subdomain: match.subdomain } : null
}
