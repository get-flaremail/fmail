import { HttpError } from '@flaremail/worker/setup/http'
import type { DefaultOptions } from '@tanstack/react-query'

const MAX_RETRY_DELAY = 30_000

export const queryDefaults: DefaultOptions = {
    queries: {
        gcTime: 30 * 60_000,
        staleTime: 60_000,
        networkMode: 'offlineFirst',
        retry: (failureCount, error) =>
            (!(error instanceof HttpError) || error.status === 429 || error.status >= 500) &&
            failureCount < 2,
        retryDelay: (failureCount, error) =>
            error instanceof HttpError && error.retryAfterSeconds !== undefined
                ? Math.min(error.retryAfterSeconds * 1000, MAX_RETRY_DELAY)
                : Math.min(1000 * 2 ** failureCount, MAX_RETRY_DELAY),
    },
    mutations: {
        // the default ('online') would pause a mutation started offline and leave its button
        // spinning. This sends it once and lets it fail.
        networkMode: 'offlineFirst',
    },
}
