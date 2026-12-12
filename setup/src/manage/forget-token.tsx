import { useQueryClient } from '@tanstack/react-query'
import { QuietButton } from '#ui/button.tsx'
import { ConfirmDialog } from '#ui/dialog.tsx'
import { forgetToken } from '@/lib/session.ts'

export function ForgetToken() {
    const queryClient = useQueryClient()
    return (
        <ConfirmDialog
            opening={{ trigger: <QuietButton>Forget the token</QuietButton> }}
            title="Forget the API token?"
            text="This browser forgets the token and what you chose during setup. Your mailbox keeps working. To manage it here again, enter a token."
            confirm="Forget it"
            onConfirm={async () => {
                await forgetToken()
                queryClient.clear()
                location.assign('/')
            }}
        />
    )
}
