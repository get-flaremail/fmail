// Usage: node scripts/icons.mts
// Android crops maskable icons and iOS rounds its own corners, so those two get square corners.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { withBrowser } from './checks/kit.mts'

const SOURCE = path.resolve('mail/public/favicon.svg')
const TARGET = path.resolve('mail/public/icons')
const ROUNDED = 'rx="228"'

const svg = readFileSync(SOURCE, 'utf8')
if (!svg.includes(ROUNDED)) throw new Error(`favicon.svg has no ${ROUNDED}`)
const square = svg.replace(ROUNDED, 'rx="0"')

const icons = [
    { name: '192.png', size: 192, svg },
    { name: '512.png', size: 512, svg },
    { name: 'maskable-512.png', size: 512, svg: square },
    { name: 'apple-touch-icon.png', size: 180, svg: square },
]

mkdirSync(TARGET, { recursive: true })
await withBrowser(async (browser) => {
    const page = await browser.newPage({ deviceScaleFactor: 1 })
    for (const icon of icons) {
        await page.setViewportSize({ width: icon.size, height: icon.size })
        const source = `data:image/svg+xml;base64,${Buffer.from(icon.svg).toString('base64')}`
        await page.setContent(
            `<style>html,body{margin:0;background:transparent}</style><img src="${source}" width="${icon.size}" height="${icon.size}">`
        )
        await page.locator('img').evaluate((image: HTMLImageElement) => image.decode())
        const png = await page.screenshot({ omitBackground: true })
        writeFileSync(path.join(TARGET, icon.name), png)
        console.log(`${icon.name}: ${icon.size} px, ${Math.round(png.length / 1024)} KiB`)
    }
})
