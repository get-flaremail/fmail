// Usage: node scripts/site/clouds.mts [folder]
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { withBrowser } from '../checks/kit.mts'

const TARGET = path.resolve(process.argv[2] ?? 'docs/public/images')

type Colour = [number, number, number]

interface Row {
    base: number
    sizes: [number, number]
    gap: number
    shade: Colour
}

interface Night {
    light: Colour
    shade: Colour
    floor?: string
}

interface Bank {
    name: string
    width: number
    height: number
    seed: number
    rows: Row[]
    span?: [number, number]
    floor?: { from: number; color: string }
    night: Night
}

const BANKS: Bank[] = [
    {
        name: 'clouds-back',
        width: 2400,
        height: 900,
        seed: 11,
        rows: [
            { base: 0.42, sizes: [120, 200], gap: 0.95, shade: [176, 190, 225] },
            { base: 0.6, sizes: [140, 230], gap: 1, shade: [180, 194, 227] },
            { base: 0.8, sizes: [160, 260], gap: 1.05, shade: [186, 199, 230] },
            { base: 1.02, sizes: [180, 290], gap: 1.1, shade: [192, 204, 233] },
        ],
        floor: { from: 0.62, color: 'rgb(226 232 246)' },
        night: { light: [118, 138, 190], shade: [26, 37, 72], floor: 'rgb(30 41 76)' },
    },
    {
        name: 'clouds-front',
        width: 2400,
        height: 460,
        seed: 29,
        rows: [
            { base: 0.7, sizes: [110, 190], gap: 0.95, shade: [186, 199, 231] },
            { base: 0.98, sizes: [140, 240], gap: 1.05, shade: [196, 208, 236] },
        ],
        floor: { from: 0.72, color: 'rgb(232 237 248)' },
        night: { light: [128, 148, 198], shade: [30, 42, 80], floor: 'rgb(22 31 58)' },
    },
    {
        name: 'cloud-puff',
        width: 1000,
        height: 420,
        seed: 47,
        span: [260, 760],
        rows: [{ base: 0.9, sizes: [110, 150], gap: 0.85, shade: [196, 208, 236] }],
        night: { light: [128, 148, 198], shade: [32, 44, 84] },
    },
]

function draw({ bank, night }: { bank: Bank; night: boolean }) {
    const mulberry = (seed: number) => {
        let a = seed
        return () => {
            a = (a + 0x6d2b79f5) | 0
            let t = Math.imul(a ^ (a >>> 15), 1 | a)
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
    }

    const perlin = (seed: number) => {
        const random = mulberry(seed)
        const order = Array.from({ length: 256 }, (_, i) => i)
        for (let i = 255; i > 0; i--) {
            const j = Math.floor(random() * (i + 1))
            const swap = order[i] as number
            order[i] = order[j] as number
            order[j] = swap
        }
        const perm = Uint8Array.from({ length: 512 }, (_, i) => order[i & 255] as number)
        const gx = Float32Array.from({ length: 8 }, (_, i) => Math.cos((i * Math.PI) / 4))
        const gy = Float32Array.from({ length: 8 }, (_, i) => Math.sin((i * Math.PI) / 4))
        const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
        const corner = (hash: number, x: number, y: number) =>
            (gx[hash & 7] as number) * x + (gy[hash & 7] as number) * y
        return (inX: number, inY: number) => {
            const xf = Math.floor(inX)
            const yf = Math.floor(inY)
            const cx = xf & 255
            const cy = yf & 255
            const x = inX - xf
            const y = inY - yf
            const u = fade(x)
            const v = fade(y)
            const p = (i: number) => perm[i] as number
            const n00 = corner(p(p(cx) + cy), x, y)
            const n10 = corner(p(p(cx + 1) + cy), x - 1, y)
            const n01 = corner(p(p(cx) + cy + 1), x, y - 1)
            const n11 = corner(p(p(cx + 1) + cy + 1), x - 1, y - 1)
            const top = n00 + u * (n10 - n00)
            const bottom = n01 + u * (n11 - n01)
            return (top + v * (bottom - top)) * 1.41
        }
    }

    const fbm = (
        noise: (x: number, y: number) => number,
        x: number,
        y: number,
        octaves: number
    ) => {
        let sum = 0
        let amplitude = 0.5
        let frequency = 1
        for (let i = 0; i < octaves; i++) {
            sum += amplitude * noise(x * frequency, y * frequency)
            frequency *= 2.03
            amplitude *= 0.52
        }
        return sum
    }

    interface Puff {
        x: number
        y: number
        r: number
        squash: number
    }

    const { width: W, height: H } = bank
    const random = mulberry(bank.seed)

    const heap = (cx: number, base: number, size: number) => {
        const puffs: Puff[] = []
        const count = 3 + Math.floor(random() * 3)
        for (let i = 0; i < count; i++) {
            const r = size * (0.45 + random() * 0.4)
            const x = cx + (i - (count - 1) / 2) * size * 0.55 + (random() - 0.5) * size * 0.2
            puffs.push({ x, y: base - r * (0.35 + random() * 0.35), r, squash: 0.78 })
        }
        puffs.push({
            x: cx + (random() - 0.5) * size * 0.3,
            y: base - size * (0.75 + random() * 0.3),
            r: size * (0.38 + random() * 0.2),
            squash: 0.9,
        })
        return puffs
    }

    const SCALE = 95
    const WARP = 55
    const SOFT = 0.5
    const EDGE = 0.3
    const AMBIENT = 0.5
    const EXTINCTION = 0.09

    const light: Colour = night ? bank.night.light : [255, 255, 255]

    const lobe = (puffs: Puff[], seed: number, shade: Colour) => {
        const warpX = perlin(seed)
        const warpY = perlin(seed + 101)
        const billows = perlin(seed + 202)
        const left = Math.max(0, Math.floor(Math.min(...puffs.map((p) => p.x - p.r * 1.6))))
        const right = Math.min(W, Math.ceil(Math.max(...puffs.map((p) => p.x + p.r * 1.6))))
        const density = new Float32Array(W * H)
        for (let y = 0; y < H; y++) {
            const top = Math.min(1, Math.max(0.25, 1.3 - y / H))
            for (let x = left; x < right; x++) {
                const wx = x + fbm(warpX, x / SCALE, y / SCALE, 5) * WARP * top
                const wy = y + fbm(warpY, x / SCALE + 7, y / SCALE + 3, 5) * WARP * top
                let shape = -9
                for (const p of puffs) {
                    const d = Math.hypot((wx - p.x) / p.r, (wy - p.y) / (p.r * p.squash))
                    shape = Math.max(shape, 1 - d)
                }
                const billow = 1 - Math.abs(fbm(billows, x / (SCALE * 0.35), y / (SCALE * 0.35), 4))
                const value = shape + (billow - 0.6) * EDGE * top
                density[y * W + x] = value <= 0 ? 0 : Math.min(1.4, value / SOFT)
            }
        }
        const image = new ImageData(W, H)
        for (let y = 0; y < H; y++) {
            for (let x = left; x < right; x++) {
                const i = y * W + x
                const d = density[i] as number
                if (d < 0.003) continue
                let depth = 0
                for (let s = 1; s <= 22; s++) {
                    const sx = Math.max(0, Math.min(W - 1, (x - s * 2) | 0))
                    const sy = (y - s * 5) | 0
                    if (sy < 0) break
                    depth += density[sy * W + sx] as number
                }
                const brightness =
                    (AMBIENT + (1 - AMBIENT) * Math.exp(-depth * EXTINCTION)) * (1 - (y / H) * 0.12)
                const alpha = Math.min(1, d * 3.2)
                const lit = Math.max(0, Math.min(1, brightness + (1 - alpha) * 0.3))
                const o = i * 4
                for (let c = 0; c < 3; c++) {
                    const dark = shade[c] as number
                    image.data[o + c] = dark + ((light[c] as number) - dark) * lit
                }
                image.data[o + 3] = alpha * alpha * (3 - 2 * alpha) * 255
            }
        }
        const canvas = new OffscreenCanvas(W, H)
        canvas.getContext('2d')?.putImageData(image, 0, 0)
        return canvas
    }

    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No 2D canvas')
    const [start, end] = bank.span ?? [-100, W + 150]
    let seed = bank.seed * 1000
    for (const row of bank.rows) {
        for (let x = start + random() * 120; x < end; ) {
            const size = row.sizes[0] + random() * (row.sizes[1] - row.sizes[0])
            const shade = night ? bank.night.shade : row.shade
            context.drawImage(lobe(heap(x, row.base * H, size), seed, shade), 0, 0)
            seed += 1
            x += size * row.gap * (0.9 + random() * 0.5)
        }
    }
    const floor = night ? bank.night.floor : bank.floor?.color
    if (bank.floor && floor) {
        const fill = context.createLinearGradient(
            0,
            bank.floor.from * H,
            0,
            (bank.floor.from + 0.15) * H
        )
        fill.addColorStop(0, 'transparent')
        fill.addColorStop(1, floor)
        context.globalCompositeOperation = 'destination-over'
        context.fillStyle = fill
        context.fillRect(0, bank.floor.from * H, W, H)
    }
    return canvas.toDataURL('image/webp', 0.86)
}

await withBrowser(async (browser) => {
    const page = await browser.newPage()
    for (const bank of BANKS) {
        for (const night of [false, true]) {
            const started = Date.now()
            // biome-ignore lint/performance/noAwaitInLoops: one picture at a time
            const url = await page.evaluate(draw, { bank, night })
            const file = path.join(TARGET, `${bank.name}${night ? '-night' : ''}.webp`)
            const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
            writeFileSync(file, bytes)
            const seconds = ((Date.now() - started) / 1000).toFixed(1)
            console.log(
                `${path.relative(process.cwd(), file)}: ${Math.round(bytes.length / 1024)} KiB, ${seconds} s`
            )
        }
    }
})
