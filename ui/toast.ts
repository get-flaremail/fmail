import { create } from 'zustand'

interface Toast {
    id: number
    text: string
    action: { label: string; run: () => void } | null
}

const SHOWN_FOR = 8000

export const useToast = create<{ toast: Toast | null }>(() => ({ toast: null }))
let hideTimer: ReturnType<typeof setTimeout> | undefined
let lastId = 0

export function hideToast() {
    clearTimeout(hideTimer)
    useToast.setState({ toast: null })
}

export function showToast(text: string, action: Toast['action'] = null) {
    clearTimeout(hideTimer)
    lastId += 1
    useToast.setState({ toast: { id: lastId, text, action } })
    hideTimer = setTimeout(hideToast, SHOWN_FOR)
}
