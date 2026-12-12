import { fileURLToPath } from 'node:url'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const DOMAIN = process.env.FMAIL_DOMAIN
const TEXT = 'Mail on your own domain, on your own Cloudflare account. Set it up in five minutes.'

function linkPreview(): Plugin {
    const image = DOMAIN ? `https://${DOMAIN}/og.png` : '/og.png'
    return {
        name: 'link-preview',
        transformIndexHtml: (html) =>
            html.replace(
                '</head>',
                `    <meta name="description" content="${TEXT}" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="FMail" />
        <meta property="og:title" content="FMail Setup" />
        <meta property="og:description" content="${TEXT}" />
        <meta property="og:image" content="${image}" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
    </head>`
            ),
    }
}

export default defineConfig({
    root: fileURLToPath(new URL('.', import.meta.url)),
    plugins: [react(), tailwindcss(), cloudflare(), linkPreview()],
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./src', import.meta.url)),
        },
    },
})
