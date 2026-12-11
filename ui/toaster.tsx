import X from 'lucide-react/icons/x'
import { hideToast, useToast } from './toast.ts'

export function Toaster() {
    const toast = useToast((state) => state.toast)
    return (
        <div role="status" className="pointer-events-none fixed bottom-6 left-6 z-50">
            {toast ? (
                <div
                    key={toast.id}
                    className="pointer-events-auto flex min-h-12 max-w-md items-center gap-4 rounded-lg bg-fg py-2 pr-2 pl-5 text-bg shadow-float"
                >
                    <span className="flex-1">{toast.text}</span>
                    {toast.action ? (
                        <button
                            type="button"
                            className="h-9 rounded px-3 font-semibold text-inverse-accent hover:bg-bg/10"
                            onClick={() => {
                                toast.action?.run()
                                hideToast()
                            }}
                        >
                            {toast.action.label}
                        </button>
                    ) : null}
                    <button
                        type="button"
                        aria-label="Close"
                        className="grid size-9 place-items-center rounded-full hover:bg-bg/10"
                        onClick={hideToast}
                    >
                        <X size={16} />
                    </button>
                </div>
            ) : null}
        </div>
    )
}
