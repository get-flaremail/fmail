import { bindings, defineConfig } from 'cf/config'

declare const process: { env: Record<string, string | undefined> }

const DOMAIN = process.env.FMAIL_DOMAIN
const PUSH_URL = process.env.PUSH_URL ?? 'https://notifications.flaremail.app'

export default defineConfig((ctx) => ({
    worker: {
        name: 'flaremail-setup',
        ...(DOMAIN ? { domains: [DOMAIN] } : {}),
        compatibilityDate: '2026-12-01',
        // A self-hosted copy sits in the same account as the mail Worker. Without this flag, a fetch
        // from one Worker to another on the same workers.dev name fails with error 1042.
        compatibilityFlags: ['global_fetch_strictly_public'],
        entrypoint: './server/index.ts',
        assets: {
            notFoundHandling: 'single-page-application',
            runWorkerFirst: ['/api/*'],
        },
        observability: { logs: { enabled: true, invocationLogs: false } },
        env: {
            PUSH_URL: bindings.text(PUSH_URL),
            CLOUDFLARE_API:
                ctx.mode === 'offline' && bindings.text('http://localhost:8788/client/v4'),
        },
    },
}))
