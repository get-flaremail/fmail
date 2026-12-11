import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'

const path = new URL('../.dev.vars', import.meta.url)
const secret = () => randomBytes(32).toString('base64url')

if (!existsSync(path)) {
    writeFileSync(path, `SIGNING_KEY=${secret()}\nENROLL_SECRET=${secret()}\n`, { mode: 0o600 })
}
