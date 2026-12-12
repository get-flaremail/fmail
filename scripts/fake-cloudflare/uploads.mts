import { account, type Binding, hex } from './account.mts'
import { deploymentOf, fail, type Reply } from './api.mts'
import * as runtime from './runtime.mts'

export const uploads: {
    account: string
    worker: string
    metadata: unknown
    moduleType: string
    moduleBytes: number
}[] = []

const text = (value: unknown) => (typeof value === 'string' ? value : '')

function runtimeFolderFor(name: string) {
    const taken = [...account.workers.values()].some((worker) => worker.runtimeFolder === name)
    return taken ? `${name}-${hex(4)}` : name
}

export async function uploadFiles(request: Request, token: string): Promise<Reply> {
    const upload = account.fileUploads.get(token)
    if (!upload || token === upload.done) return fail(401, 10_000, 'Authentication error')
    const form = await request.formData()
    for (const [hash, value] of form.entries()) {
        if (!upload.missing.has(hash)) continue
        const base64 = typeof value === 'string' ? value : await value.text()
        account.files.set(hash, Buffer.from(base64, 'base64'))
        upload.missing.delete(hash)
    }
    return upload.missing.size === 0
        ? { status: 201, result: { jwt: upload.done } }
        : { status: 202, result: { jwt: null } }
}

function bindingsOf(value: unknown): Binding[] {
    if (!Array.isArray(value)) return []
    return value.map((item: unknown) => ({
        type: text(Reflect.get(Object(item), 'type')),
        name: text(Reflect.get(Object(item), 'name')),
        ...Object.fromEntries(
            ['class_name', 'bucket_name', 'text']
                .map((key) => [key, Reflect.get(Object(item), key)])
                .filter(([, field]) => typeof field === 'string')
        ),
    }))
}

function filesOf(
    metadata: object,
    previous:
        | { files: Map<string, string> | null; filesConfig: Record<string, unknown> }
        | undefined
) {
    const assets: unknown = Reflect.get(metadata, 'assets')
    const token = text(Reflect.get(Object(assets), 'jwt'))
    if (token) {
        const upload = account.fileUploads.get(token)
        if (!upload || upload.done !== token || upload.missing.size > 0) return null
        const config: unknown = Reflect.get(Object(assets), 'config')
        return {
            files: new Map(
                Object.entries(upload.manifest).map(([file, entry]) => [file, entry.hash])
            ),
            filesConfig: typeof config === 'object' && config !== null ? { ...config } : {},
        }
    }
    if (Reflect.get(metadata, 'keep_assets') === true && previous) {
        return { files: previous.files, filesConfig: previous.filesConfig }
    }
    return { files: null, filesConfig: {} }
}

export async function uploadWorker(
    request: Request,
    upload: { accountId: string; tokenAccount: string; name: string }
): Promise<Reply> {
    const { accountId, name } = upload
    const previous = account.workers.get(name)
    if (accountId !== upload.tokenAccount || (previous && previous.account !== accountId)) {
        return fail(403, 10_000, 'Authentication error')
    }
    const form = await request.formData()
    const metadataPart = form.get('metadata')
    if (metadataPart === null) return fail(400, 10_021, 'No metadata')
    const parsed: unknown = JSON.parse(
        typeof metadataPart === 'string' ? metadataPart : await metadataPart.text()
    )
    const metadata = Object(parsed)
    const modulePart = form.get(text(Reflect.get(metadata, 'main_module')))
    if (!(modulePart instanceof File)) return fail(400, 10_021, 'No main module')
    uploads.push({
        account: accountId,
        worker: name,
        metadata: parsed,
        moduleType: modulePart.type,
        moduleBytes: modulePart.size,
    })

    const bindings = bindingsOf(Reflect.get(metadata, 'bindings'))
    const migrations: unknown = Reflect.get(metadata, 'migrations')
    const classes: unknown = Reflect.get(Object(migrations), 'new_sqlite_classes')
    const migrated = Array.isArray(classes) && classes.includes('Mailbox')
    if (!(previous || migrated) && bindings.some((item) => item.class_name === 'Mailbox')) {
        return fail(
            400,
            10_074,
            'Cannot create binding for class Mailbox because it is not currently configured to implement Durable Objects. Did you forget to apply a migration?'
        )
    }
    for (const binding of bindings.filter((item) => item.type === 'r2_bucket')) {
        if (!account.buckets.has(binding.bucket_name ?? '')) {
            return fail(400, 10_085, `R2 bucket '${binding.bucket_name}' not found`)
        }
    }
    const files = filesOf(metadata, previous)
    if (!files) return fail(400, 10_203, 'The token of the files upload is not valid')
    const keepTypes: unknown = Reflect.get(metadata, 'keep_bindings')
    const keep = previous && Array.isArray(keepTypes) ? keepTypes : []
    const kept = (previous?.bindings ?? []).filter(
        (binding) =>
            keep.includes(binding.type) && !bindings.some((item) => item.name === binding.name)
    )
    const now = new Date().toISOString()
    const worker = {
        name,
        account: accountId,
        runtimeFolder: previous?.runtimeFolder ?? runtimeFolderFor(name),
        createdOn: previous?.createdOn ?? now,
        modifiedOn: now,
        module: await modulePart.text(),
        compatibilityDate: text(Reflect.get(metadata, 'compatibility_date')),
        bindings: [...bindings, ...kept],
        ...files,
        urlEnabled: previous?.urlEnabled ?? false,
    }
    account.workers.set(name, worker)
    runtime.deploy(deploymentOf(worker))
    return { result: { id: name, etag: hex(16), modified_on: now } }
}
