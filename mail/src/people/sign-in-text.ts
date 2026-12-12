import { PASSWORD_MIN_LENGTH } from '@flaremail/worker/contract'
import { MailError, problemOf } from '@/lib/connection.ts'

export const NEW_PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters`

function minutesOf(seconds: number) {
    const minutes = Math.ceil(seconds / 60)
    return minutes === 1 ? 'a minute' : `${minutes} minutes`
}

export function signInProblem(error: Error) {
    if (error instanceof MailError && error.code === 'login_invalid') {
        return 'The username or password is not right.'
    }
    if (error instanceof MailError && error.code === 'password_invalid') {
        return 'The current password is not right.'
    }
    if (error instanceof MailError && error.code === 'login_wait') {
        return `Too many wrong passwords. Try again in ${minutesOf(error.retryAfterSeconds ?? 60)}.`
    }
    return problemOf(error)
}
