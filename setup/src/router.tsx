import { createRootRoute, createRoute, createRouter, Navigate } from '@tanstack/react-router'
import { Layout } from '@/layout.tsx'
import { MailboxPage } from '@/manage/mailbox-page.tsx'

const rootRoute = createRootRoute({ component: Layout })

const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: MailboxPage,
})

const recipientsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'recipients',
    validateSearch: (search: Record<string, unknown>) => ({
        address: typeof search.address === 'string' ? search.address : '',
    }),
    component: MailboxPage,
})

export const router = createRouter({
    routeTree: rootRoute.addChildren([homeRoute, recipientsRoute]),
    defaultNotFoundComponent: () => <Navigate to="/" replace={true} />,
})

declare module '@tanstack/react-router' {
    interface Register {
        router: typeof router
    }
}
