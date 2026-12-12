// Usage: node scripts/demo/serve.mts
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const BUILD = path.resolve('.workspace/demo/dist')
const CONFIG = path.resolve('.workspace/demo/serve/wrangler.json')
const DEMO_PORT = 8791

if (!existsSync(path.join(BUILD, 'index.html'))) {
    throw new Error('No demo yet: run node scripts/demo/build.mts')
}
mkdirSync(path.dirname(CONFIG), { recursive: true })
writeFileSync(
    CONFIG,
    JSON.stringify({
        name: 'fmail-demo',
        compatibility_date: '2026-12-01',
        assets: { directory: BUILD, not_found_handling: 'single-page-application' },
    })
)
const server = spawn(
    'npx',
    [
        'wrangler',
        'dev',
        '--config',
        CONFIG,
        '--port',
        String(DEMO_PORT),
        '--show-interactive-dev-session=false',
    ],
    { stdio: ['ignore', 'ignore', 'inherit'], detached: true }
)
const stop = () => {
    if (server.pid !== undefined && server.exitCode === null) process.kill(-server.pid, 'SIGTERM')
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
server.on('exit', (code) => {
    process.exitCode = code ?? 0
})
console.log(`The demo: http://localhost:${DEMO_PORT}/demo`)
