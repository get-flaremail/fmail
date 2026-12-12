import {
    ATTACHMENT_LINK_SECONDS,
    type Attachment,
    type AttachmentId,
} from '@flaremail/worker/contract'
import type { LucideIcon } from 'lucide-react'
import Calendar from 'lucide-react/icons/calendar'
import Download from 'lucide-react/icons/download'
import File from 'lucide-react/icons/file'
import FileArchive from 'lucide-react/icons/file-archive'
import FileImage from 'lucide-react/icons/file-image'
import FileText from 'lucide-react/icons/file-text'
import Mail from 'lucide-react/icons/mail'
import X from 'lucide-react/icons/x'
import * as Dialog from 'radix-ui/dialog'
import { useState } from 'react'
import { atMailbox } from '@/lib/connection.ts'
import { size } from '@/lib/format.ts'

const RELOAD_LINKS_AFTER_MS = (ATTACHMENT_LINK_SECONDS * 1000) / 2

const KINDS: readonly [(mimeType: string) => boolean, LucideIcon][] = [
    [(type) => type.startsWith('image/'), FileImage],
    [(type) => type === 'application/pdf' || type.startsWith('text/plain'), FileText],
    [(type) => type.startsWith('text/calendar'), Calendar],
    [(type) => type === 'message/rfc822', Mail],
    [(type) => type.includes('zip') || type.includes('compressed'), FileArchive],
]

function iconOf(mimeType: string) {
    return KINDS.find(([matches]) => matches(mimeType.toLowerCase()))?.[1] ?? File
}

function download(url: string, filename: string) {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
}

function ImageViewer({ file, onClose }: { file: Attachment; onClose: () => void }) {
    return (
        <Dialog.Root open={true} onOpenChange={(open) => (open ? null : onClose())}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-black/80" />
                <Dialog.Content className="fixed inset-0 z-50 flex flex-col p-4 text-white outline-none">
                    <div className="flex items-center gap-3">
                        <Dialog.Title className="min-w-0 flex-1 truncate font-medium">
                            {file.filename}
                        </Dialog.Title>
                        <Dialog.Description className="sr-only">
                            The image, at the size of the window
                        </Dialog.Description>
                        <a
                            href={atMailbox(file.url)}
                            download={file.filename}
                            aria-label="Download"
                            title="Download"
                            className="grid size-10 place-items-center rounded-full hover:bg-white/10"
                        >
                            <Download size={20} />
                        </a>
                        <Dialog.Close
                            aria-label="Close"
                            className="grid size-10 place-items-center rounded-full hover:bg-white/10"
                        >
                            <X size={20} />
                        </Dialog.Close>
                    </div>
                    <div className="grid min-h-0 flex-1 place-items-center p-4">
                        <img
                            src={atMailbox(file.url)}
                            alt={file.filename}
                            className="max-h-full max-w-full object-contain"
                        />
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    )
}

export function Attachments({
    files,
    loadedAt,
    reload,
}: {
    files: readonly Attachment[]
    loadedAt: number
    reload: (id: AttachmentId) => Promise<Attachment | undefined>
}) {
    const [viewing, setViewing] = useState<Attachment | null>(null)
    if (files.length === 0) return null

    const open = async (file: Attachment) => {
        const current = Date.now() - loadedAt > RELOAD_LINKS_AFTER_MS ? await reload(file.id) : file
        if (!current) return
        if (current.mimeType.startsWith('image/')) setViewing(current)
        else download(atMailbox(current.url), current.filename)
    }

    return (
        <section aria-label="Files" className="mt-5 border-line border-t pt-4">
            <h3 className="font-semibold text-muted text-xs">
                {files.length === 1 ? 'One file' : `${files.length} files`}
            </h3>
            <ul className="mt-2 flex flex-wrap gap-2">
                {files.map((file) => {
                    const Icon = iconOf(file.mimeType)
                    return (
                        <li key={file.id}>
                            <button
                                type="button"
                                onClick={() => open(file)}
                                title={file.filename}
                                className="flex w-56 items-center gap-3 rounded-lg border border-line px-3 py-2 text-left hover:bg-hover"
                            >
                                <Icon size={20} className="shrink-0 text-accent" />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate font-medium">
                                        {file.filename || 'Unnamed file'}
                                    </span>
                                    <span className="block text-muted text-xs">
                                        {size(file.size)}
                                    </span>
                                </span>
                            </button>
                        </li>
                    )
                })}
            </ul>
            {viewing ? <ImageViewer file={viewing} onClose={() => setViewing(null)} /> : null}
        </section>
    )
}
