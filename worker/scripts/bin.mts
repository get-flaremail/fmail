import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

// A tool from node_modules/.bin, as Node looks for packages: here, or in a folder above, where npm
// puts the tools of the repo's workspaces
export function bin(name: 'tsc' | 'wrangler') {
    for (let folder = root; ; folder = dirname(folder)) {
        const file = join(folder, 'node_modules/.bin', name)
        if (existsSync(file)) return file
        if (dirname(folder) === folder) throw new Error(`${name} is not installed`)
    }
}
