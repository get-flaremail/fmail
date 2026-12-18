// @ts-check
import { fileURLToPath } from 'node:url'
import { satteri } from '@astrojs/markdown-satteri'
import mdx from '@astrojs/mdx'
import { defineConfig, fontProviders } from 'astro/config'

// npm workspaces install the font packages in the root node_modules
const fonts = fontProviders.npm({
    remote: false,
    resolve: (id) => fileURLToPath(import.meta.resolve(id)),
})

export default defineConfig({
    site: 'https://flaremail.app',
    integrations: [mdx()],
    markdown: {
        processor: satteri({ features: { smartPunctuation: false } }),
    },
    fonts: [
        {
            provider: fonts,
            name: 'Instrument Serif',
            cssVariable: '--serif',
            weights: [400],
            styles: ['normal', 'italic'],
            fallbacks: ['Iowan Old Style', 'Georgia', 'serif'],
        },
        {
            provider: fonts,
            name: 'Inter',
            cssVariable: '--sans',
            weights: ['100 900'],
            styles: ['normal'],
            options: { package: '@fontsource-variable/inter', file: 'wght.css' },
            fallbacks: [
                'ui-sans-serif',
                'system-ui',
                '-apple-system',
                'Segoe UI',
                'Roboto',
                'sans-serif',
            ],
        },
    ],
    vite: {
        build: {
            // The minifier puts animation-timeline into the animation shorthand, which browsers
            // reject, so the header would not fade in as the page scrolls
            cssMinify: false,
        },
    },
})
