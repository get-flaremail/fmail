import { showToast } from '#ui/toast.ts'

export async function copyToClipboard(text: string, done: string) {
    await navigator.clipboard.writeText(text)
    showToast(done)
}
