import { useMutation } from '@tanstack/react-query'
import LogOut from 'lucide-react/icons/log-out'
import UserPlus from 'lucide-react/icons/user-plus'
import { Menu } from '#ui/menu.tsx'
import { type Account, accountsInBrowser, place } from '@/hosted/accounts.ts'
import { signOutOfAll } from '@/people/session.ts'

const nameOf = (account: Pick<Account, 'name' | 'role'>) =>
    account.name || (account.role === 'owner' ? 'Owner' : 'Member')

export function OtherAccounts() {
    const current = place.kind === 'account' ? place.slot : -1
    const others = accountsInBrowser().filter(({ slot }) => slot !== current)
    return (
        <>
            {others.map(({ slot, account }) => (
                <Menu.Item key={account.id} asChild={true}>
                    <a href={`/u/${slot}/inbox`}>
                        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-accent text-xs">
                            {nameOf(account).charAt(0).toUpperCase()}
                        </span>
                        <span className="min-w-0">
                            <span className="block truncate">{nameOf(account)}</span>
                            <span className="block truncate text-muted text-xs">
                                {account.address}
                            </span>
                        </span>
                    </a>
                </Menu.Item>
            ))}
            <Menu.Item asChild={true}>
                <a href="/add">
                    <UserPlus size={16} />
                    Add another account
                </a>
            </Menu.Item>
            <Menu.Separator />
        </>
    )
}

export function SignOutOfAll() {
    const signingOut = useMutation({ mutationFn: signOutOfAll })
    const busy = signingOut.isPending || signingOut.isSuccess
    return (
        <Menu.Item
            disabled={busy}
            onSelect={(event) => {
                event.preventDefault()
                signingOut.mutate()
            }}
        >
            <LogOut size={16} />
            {busy ? 'Signing out…' : 'Sign out of all accounts'}
        </Menu.Item>
    )
}
