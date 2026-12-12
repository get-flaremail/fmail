import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { followTheme } from '#ui/theme.ts'
import { ON_OUR_HOST, place } from '@/hosted/accounts.ts'
import { Lobby } from '@/hosted/lobby.tsx'
import { queryClient } from '@/lib/queries.ts'
import { router } from '@/router.tsx'
import { useSettings } from '@/store/settings.ts'
import './styles.css'

followTheme(
    () => useSettings.getState().theme,
    (listener) => useSettings.subscribe(listener)
)

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')

createRoot(root).render(
    <StrictMode>
        <QueryClientProvider client={queryClient}>
            {ON_OUR_HOST && place.kind === 'lobby' ? <Lobby /> : <RouterProvider router={router} />}
        </QueryClientProvider>
    </StrictMode>
)
