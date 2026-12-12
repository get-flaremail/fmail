export const MAIN_MODULE = 'index.js'

const WEB_APP = { not_found_handling: 'single-page-application', run_worker_first: ['/v1/*'] }

export interface WorkerUpload {
    compatibilityDate: string
    bucket: string
    firstInstall: { signingKey: string } | null
    pushUrl: string | undefined
    web: { files: string; release: string; headers: string } | null
    setupUrl?: string
}

export function workerUploadMetadata(upload: WorkerUpload) {
    const bindings = [
        { type: 'durable_object_namespace', name: 'MAILBOX', class_name: 'Mailbox' },
        { type: 'r2_bucket', name: 'BLOBS', bucket_name: upload.bucket },
        { type: 'send_email', name: 'EMAIL' },
        ...(upload.pushUrl ? [{ type: 'plain_text', name: 'PUSH_URL', text: upload.pushUrl }] : []),
        ...(upload.web
            ? [{ type: 'plain_text', name: 'WEB_RELEASE', text: upload.web.release }]
            : []),
        ...(upload.setupUrl
            ? [{ type: 'plain_text', name: 'SETUP_URL', text: upload.setupUrl }]
            : []),
    ]
    const install = upload.firstInstall
        ? {
              bindings: [
                  ...bindings,
                  {
                      type: 'secret_text',
                      name: 'SIGNING_KEY',
                      text: upload.firstInstall.signingKey,
                  },
              ],
              migrations: { new_tag: 'v1', new_sqlite_classes: ['Mailbox'] },
          }
        : {
              bindings,
              keep_bindings: ['secret_text', 'plain_text'],
          }
    let files = {}
    if (upload.web) {
        const config = { ...WEB_APP, _headers: upload.web.headers }
        files = { assets: { jwt: upload.web.files, config } }
    } else if (!upload.firstInstall) files = { keep_assets: true }
    return {
        main_module: MAIN_MODULE,
        compatibility_date: upload.compatibilityDate,
        ...install,
        ...files,
    }
}
