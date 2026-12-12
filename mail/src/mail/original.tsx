import type { Message } from '@flaremail/worker/contract'
import { useQuery } from '@tanstack/react-query'
import Download from 'lucide-react/icons/download'
import X from 'lucide-react/icons/x'
import * as Dialog from 'radix-ui/dialog'
import { QuietButton } from '#ui/button.tsx'
import { mailbox, problemOf } from '@/lib/connection.ts'
import { exactDate } from '@/lib/format.ts'
import { mailKeys } from '@/lib/queries.ts'

const SHOWN_BYTES = 200_000

function saveAs(bytes: Uint8Array<ArrayBuffer>, filename: string) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'message/rfc822' }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function Row({ name, value }: { name: string; value: string }) {
    return (
        <>
            <dt className="text-muted">{name}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
        </>
    )
}

export function Original({ message, onClose }: { message: Message; onClose: () => void }) {
    const original = useQuery({
        queryKey: mailKeys.original(message.id),
        queryFn: () => mailbox.original(message.id),
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 0,
    })
    const check = (result: string | null | undefined) => result ?? 'not checked'
    const text = original.data
        ? new TextDecoder().decode(original.data.subarray(0, SHOWN_BYTES))
        : ''

    return (
        <Dialog.Root open={true} onOpenChange={(open) => (open ? null : onClose())}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
                <Dialog.Content className="-translate-x-1/2 -translate-y-1/2 fixed top-1/2 left-1/2 z-50 flex h-[85vh] w-[min(60rem,calc(100vw-2rem))] flex-col rounded-2xl bg-raised text-fg shadow-float outline-none">
                    <div className="flex items-center gap-2 border-line border-b px-6 py-3">
                        <Dialog.Title className="flex-1 font-semibold text-lg">
                            Original message
                        </Dialog.Title>
                        <QuietButton
                            disabled={!original.data}
                            onClick={() =>
                                original.data && saveAs(original.data, `message-${message.id}.eml`)
                            }
                        >
                            <Download size={16} />
                            Download
                        </QuietButton>
                        <Dialog.Close
                            aria-label="Close"
                            className="grid size-10 place-items-center rounded-full text-muted hover:bg-hover"
                        >
                            <X size={20} />
                        </Dialog.Close>
                    </div>
                    <Dialog.Description asChild={true}>
                        <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1 border-line border-b px-6 py-4 text-sm">
                            <Row name="Message ID" value={message.rfcMessageId ?? 'none'} />
                            <Row name="Received" value={exactDate(message.date)} />
                            <Row name="From" value={message.from.address} />
                            <Row name="SPF" value={check(message.auth?.spf)} />
                            <Row name="DKIM" value={check(message.auth?.dkim)} />
                            <Row name="DMARC" value={check(message.auth?.dmarc)} />
                        </dl>
                    </Dialog.Description>
                    <div className="min-h-0 flex-1 overflow-auto px-6 py-4">
                        {original.isError ? (
                            <p role="alert" className="text-danger">
                                {problemOf(original.error)}
                            </p>
                        ) : (
                            <pre className="whitespace-pre-wrap break-all font-mono text-xs leading-relaxed">
                                {original.isPending ? 'Loading…' : text}
                                {original.data && original.data.length > SHOWN_BYTES
                                    ? '\n\n… The rest is in the download.'
                                    : null}
                            </pre>
                        )}
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    )
}
