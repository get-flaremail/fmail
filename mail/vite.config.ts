import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const DEMO_HOST = process.env.FMAIL_DEMO_DOMAIN ?? 'inbox.flaremail.app'
const MAILBOXES = process.env.FMAIL_MAILBOXES ?? 'https:'
const DEMO_TITLE = 'FMail demo'
const DEMO_TEXT =
    'Try FMail with made-up mail, right in your browser. Nothing you do leaves the tab.'

function demoPage(): Plugin {
    return {
        name: 'demo-page',
        transformIndexHtml: (html) =>
            html.replace('<title>FMail</title>', `<title>${DEMO_TITLE}</title>`).replace(
                '</head>',
                `    <meta name="description" content="${DEMO_TEXT}" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="FMail" />
        <meta property="og:title" content="${DEMO_TITLE}" />
        <meta property="og:description" content="${DEMO_TEXT}" />
        <meta property="og:image" content="https://${DEMO_HOST}/og.png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
    </head>`
            ),
    }
}

const SETUP_URL = `https://${process.env.FMAIL_DOMAIN || 'setup.flaremail.app'}`

const DEMO_PUBLIC = fileURLToPath(new URL('../.workspace/demo/public', import.meta.url))
const DEMO_BUILD = fileURLToPath(new URL('../.workspace/demo/dist', import.meta.url))

export default defineConfig(({ mode }) => {
    const hosted = mode === 'hosted'
    return {
        root: fileURLToPath(new URL('.', import.meta.url)),
        plugins: [react(), tailwindcss(), ...(hosted ? [demoPage()] : [])],
        define: {
            'import.meta.env.SETUP_URL': JSON.stringify(SETUP_URL),
            'import.meta.env.MAILBOXES': JSON.stringify(MAILBOXES),
        },
        resolve: {
            alias: {
                '@': fileURLToPath(new URL('./src', import.meta.url)),
            },
        },
        ...(hosted
            ? { publicDir: DEMO_PUBLIC, build: { outDir: DEMO_BUILD, emptyOutDir: true } }
            : {}),
        server: {
            port: 5173,
            strictPort: true,
            ...(hosted
                ? {}
                : { proxy: { '/v1': process.env.FMAIL_MAILBOX ?? 'http://localhost:8787' } }),
        },
    }
})
