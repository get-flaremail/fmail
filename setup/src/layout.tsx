import { Outlet } from '@tanstack/react-router'
import { Toaster } from '#ui/toaster.tsx'
import { useSession } from '@/lib/session.ts'
import { ForgetToken } from '@/manage/forget-token.tsx'

export function Layout() {
    const session = useSession()
    return (
        <div className="min-h-full bg-bg text-fg">
            <header className="mx-auto flex max-w-3xl items-center gap-3 px-5 pt-6 pb-4">
                <img src="/favicon.svg" alt="" className="size-8" />
                <span className="flex-1 font-semibold text-xl">FMail Setup</span>
                {session.data?.connected ? <ForgetToken /> : null}
            </header>
            <main className="mx-auto flex max-w-3xl flex-col gap-6 px-5 pb-16">
                <Outlet />
            </main>
            <Toaster />
        </div>
    )
}
