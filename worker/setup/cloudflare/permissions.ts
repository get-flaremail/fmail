import { APP_NAME } from '../names.ts'

export const PERMISSIONS = {
    zoneRead: { label: 'Zone Read', group: 'c8fed203ed3043cba015a93ad1616f1f' },
    zoneSettings: {
        label: 'Zone Settings Write',
        group: '3030687196b94b638145a3953da2b699',
    },
    dns: { label: 'DNS Write', group: '4755a26eedb94da69e1066d98aa820be' },
    routingRules: {
        label: 'Email Routing Rules Write',
        group: '79b3ec0d10ce4148a8f8bdc0cc5f97f2',
    },
    routingAddresses: {
        label: 'Email Routing Addresses Write',
        group: 'e4589eb09e63436686cd64252a3aebeb',
    },
    sending: {
        label: 'Email Sending Write',
        group: '5df633d6b41c42bcaf5b4a62b9d14b64',
    },
    workers: {
        label: 'Workers Scripts Write',
        group: 'e086da7e2179491d91ee5f35b3ca210a',
    },
    r2: {
        label: 'Workers R2 Storage Write',
        group: 'bf7481a1826f439697cb59a20b22293e',
    },
    analytics: {
        label: 'Account Analytics Read',
        group: 'b89a480218d04ceb98b4fe57ca29dc1f',
    },
    billing: {
        label: 'Billing Read',
        group: '7cf72faf220841aabcfdfab81c43c4f6',
    },
} as const

export type PermissionId = keyof typeof PERMISSIONS

const permissions = Object.values(PERMISSIONS)

const TOKEN_NAME = `${APP_NAME} app`

export const TOKEN_PAGE_URL = `https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=${encodeURIComponent(
    JSON.stringify(permissions.map((permission) => ({ key: permission.group, type: 'edit' })))
)}&name=${encodeURIComponent(TOKEN_NAME)}`

export const DASHBOARD = {
    home: 'https://dash.cloudflare.com/',
    addDomain: (accountId: string) => `https://dash.cloudflare.com/${accountId}/add-site`,
    domain: (accountId: string, domain: string) =>
        `https://dash.cloudflare.com/${accountId}/${domain}`,
    dns: (accountId: string, domain: string) =>
        `https://dash.cloudflare.com/${accountId}/${domain}/dns/records`,
    emailRouting: (accountId: string, domain: string) =>
        `https://dash.cloudflare.com/${accountId}/${domain}/email/routing/overview`,
    r2: (accountId: string) => `https://dash.cloudflare.com/${accountId}/r2/overview`,
    tokens: (accountId: string) => `https://dash.cloudflare.com/${accountId}/api-tokens`,
}
