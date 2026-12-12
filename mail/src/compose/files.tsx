import FileIcon from 'lucide-react/icons/file'
import Paperclip from 'lucide-react/icons/paperclip'
import X from 'lucide-react/icons/x'
import { useRef } from 'react'
import { IconButton } from '#ui/button.tsx'
import {
    attachFiles,
    type Composer,
    changeContent,
    forgetUpload,
    useUploads,
} from '@/compose/store.ts'
import { size } from '@/lib/format.ts'

function FileChip({
    name,
    bytes,
    progress,
    problem,
    remove,
}: {
    name: string
    bytes: number
    progress: number | null
    problem: string | null
    remove: () => void
}) {
    return (
        <li
            className={`relative flex h-9 w-60 items-center gap-2 overflow-hidden rounded-lg border px-2 text-sm ${problem ? 'border-danger text-danger' : 'border-line-strong'}`}
            title={problem ?? name}
        >
            <FileIcon size={16} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="shrink-0 text-muted text-xs">
                {problem ? 'Not uploaded' : size(bytes)}
            </span>
            <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={remove}
                className="grid size-6 shrink-0 place-items-center rounded-full hover:bg-hover"
            >
                <X size={14} />
            </button>
            {progress === null ? null : (
                <span
                    role="progressbar"
                    aria-label={`Uploading ${name}`}
                    aria-valuenow={Math.round(progress * 100)}
                    className="absolute bottom-0 left-0 h-0.5 bg-primary"
                    style={{ width: `${Math.max(progress * 100, 4)}%` }}
                />
            )}
        </li>
    )
}

export function ComposerFiles({ composer }: { composer: Composer }) {
    const uploads = useUploads((state) => state.uploads).filter(
        (upload) => upload.composer === composer.id && (!upload.inline || upload.problem !== null)
    )
    const { context, files } = composer.content
    const kept = context.kind === 'forward' ? context.attachmentIds : []
    const originals = composer.originals.filter((original) => kept.includes(original.id))
    const attached = files.filter((file) => !file.inline)
    if (uploads.length + attached.length + originals.length === 0) return null
    return (
        <ul aria-label="Files" className="flex flex-wrap gap-2 px-4 py-2">
            {originals.map((original) => (
                <FileChip
                    key={original.id}
                    name={original.filename}
                    bytes={original.size}
                    progress={null}
                    problem={null}
                    remove={() =>
                        context.kind === 'forward' &&
                        changeContent(composer.id, {
                            context: {
                                ...context,
                                attachmentIds: context.attachmentIds.filter(
                                    (id) => id !== original.id
                                ),
                            },
                        })
                    }
                />
            ))}
            {attached.map((file) => (
                <FileChip
                    key={file.id}
                    name={file.filename}
                    bytes={file.size}
                    progress={null}
                    problem={null}
                    remove={() =>
                        changeContent(composer.id, {
                            files: files.filter((other) => other.id !== file.id),
                        })
                    }
                />
            ))}
            {uploads.map((upload) => (
                <FileChip
                    key={upload.id}
                    name={upload.filename}
                    bytes={upload.size}
                    progress={upload.problem === null ? upload.progress : null}
                    problem={upload.problem}
                    remove={() => forgetUpload(upload.id)}
                />
            ))}
        </ul>
    )
}

export function AttachButton({ composer }: { composer: Composer }) {
    const input = useRef<HTMLInputElement>(null)
    return (
        <>
            <IconButton label="Attach files" onClick={() => input.current?.click()}>
                <Paperclip size={18} />
            </IconButton>
            <input
                ref={input}
                type="file"
                multiple={true}
                hidden={true}
                aria-hidden={true}
                tabIndex={-1}
                onChange={(event) => {
                    attachFiles(composer.id, event.target.files)
                    event.target.value = ''
                }}
            />
        </>
    )
}
