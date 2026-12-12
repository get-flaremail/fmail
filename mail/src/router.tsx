import {
    createRootRoute,
    createRoute,
    createRouter,
    lazyRouteComponent,
    Navigate,
    Outlet,
} from '@tanstack/react-router'
import { place } from '@/hosted/accounts.ts'
import { Home, MailLayout, NotFound } from '@/mail/shell.tsx'
import { LabelScreen, SearchScreen, ViewScreen } from '@/mail/thread-list.tsx'
import { PairScreen } from '@/people/sign-in.tsx'

const ConversationScreen = lazyRouteComponent(
    () => import('@/mail/conversation.tsx'),
    'ConversationScreen'
)
const DraftsScreen = lazyRouteComponent(() => import('@/compose/drafts-view.tsx'), 'DraftsScreen')
const SettingsScreen = lazyRouteComponent(
    () => import('@/settings/settings-screen.tsx'),
    'SettingsScreen'
)
const ApproveScreen = lazyRouteComponent(() => import('@/people/approve.tsx'), 'ApproveScreen')

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFound })
const pairRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'pair',
    component: PairScreen,
})
const approveRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'approve',
    component: ApproveScreen,
})
const mailRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: 'mail',
    component: MailLayout,
})
const homeRoute = createRoute({ getParentRoute: () => mailRoute, path: '/', component: Home })
interface ViewSearch {
    address?: string
    unread?: true
}

const viewRoute = createRoute({
    getParentRoute: () => mailRoute,
    path: '$view',
    validateSearch: (search: Record<string, unknown>): ViewSearch => ({
        ...(typeof search.address === 'string' && search.address
            ? { address: search.address }
            : {}),
        ...(search.unread === true ? { unread: true } : {}),
    }),
    component: ViewScreen,
})
const draftsRoute = createRoute({
    getParentRoute: () => mailRoute,
    path: 'drafts',
    component: DraftsScreen,
})
const settingsRoute = createRoute({
    getParentRoute: () => mailRoute,
    path: 'settings',
    component: () => (
        <Navigate to="/settings/$section" params={{ section: 'general' }} replace={true} />
    ),
})
const settingsSectionRoute = createRoute({
    getParentRoute: () => mailRoute,
    path: 'settings/$section',
    component: SettingsScreen,
})
const labelRoute = createRoute({
    getParentRoute: () => mailRoute,
    path: 'label/$labelId',
    component: LabelScreen,
})
const searchRoute = createRoute({
    getParentRoute: () => mailRoute,
    path: 'search',
    validateSearch: (search: Record<string, unknown>): { q?: string } =>
        typeof search.q === 'string' ? { q: search.q } : {},
    component: SearchScreen,
})

const conversationRoute = createRoute({
    getParentRoute: () => viewRoute,
    path: '$threadId',
    component: ConversationScreen,
})
const labeledConversationRoute = createRoute({
    getParentRoute: () => labelRoute,
    path: '$threadId',
    component: ConversationScreen,
})
const foundConversationRoute = createRoute({
    getParentRoute: () => searchRoute,
    path: '$threadId',
    component: ConversationScreen,
})

export const router = createRouter({
    defaultPreload: 'intent',
    basepath: place.kind === 'account' || place.kind === 'demo' ? place.base : '/',
    routeTree: rootRoute.addChildren([
        pairRoute,
        approveRoute,
        mailRoute.addChildren([
            homeRoute,
            draftsRoute,
            settingsRoute,
            settingsSectionRoute,
            viewRoute.addChildren([conversationRoute]),
            labelRoute.addChildren([labeledConversationRoute]),
            searchRoute.addChildren([foundConversationRoute]),
        ]),
    ]),
})

declare module '@tanstack/react-router' {
    interface Register {
        router: typeof router
    }
}
