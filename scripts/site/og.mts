// Usage: npm run build -w docs && node scripts/site/og.mts
// A server of its own serves the build, because the browser loads no fonts from file: addresses.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { withBrowser } from '../checks/kit.mts'

const SITE = path.resolve('docs/dist')
const TARGET = path.resolve('docs/public/images/og.jpg')

if (!existsSync(SITE)) throw new Error('Build the site first: npm run build -w docs')

const TYPES: Record<string, string> = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
}

const server = createServer(async (request, response) => {
    const route = new URL(request.url ?? '/', 'http://localhost').pathname
    const file = path.join(SITE, route.endsWith('/') ? `${route}index.html` : route)
    if (!file.startsWith(SITE)) return response.writeHead(403).end()
    try {
        const body = await readFile(file)
        response.writeHead(200, {
            'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        })
        response.end(body)
    } catch {
        response.writeHead(404).end()
    }
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address() as AddressInfo

try {
    await withBrowser(async (browser) => {
        const page = await browser.newPage({
            viewport: { width: 1200, height: 630 },
            deviceScaleFactor: 1,
            reducedMotion: 'reduce',
        })
        await page.goto(`http://127.0.0.1:${port}/`)
        await page.addStyleTag({
            content:
                '.top { display: none !important } .hero { margin-top: 0 !important; padding-top: 0 !important } .hero-copy { padding-top: 94px !important }',
        })
        // lazy images below the hero never load here, and their decode() would never settle
        await page.evaluate(async () => {
            await document.fonts.ready
            const hero = [...document.querySelectorAll<HTMLImageElement>('.hero img')]
            await Promise.all(hero.map((image) => image.decode()))
        })
        await page.screenshot({ path: TARGET, type: 'jpeg', quality: 88 })
        console.log(`${path.relative(process.cwd(), TARGET)}: 1200 × 630`)
    })
} finally {
    server.close()
}
