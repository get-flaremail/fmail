import { useMatch } from '@tanstack/react-router'
import { DomainSection } from '@/manage/domains.tsx'
import { Overview, TellAFriend } from '@/manage/overview.tsx'
import { RecipientsSection } from '@/manage/recipients.tsx'
import { RemoveSection } from '@/manage/remove.tsx'
import { UsageSection } from '@/manage/usage.tsx'
import { WithMailbox } from '@/setup/setup-screen.tsx'

// Outside the component, so that React calls it once, when the section appears
const scrollIntoView = (node: HTMLElement | null) => node?.scrollIntoView()

export function MailboxPage() {
    const fromMailApp = useMatch({ from: '/recipients', shouldThrow: false })
    const address = fromMailApp?.search.address ?? ''
    return (
        <WithMailbox>
            {(mailbox, notes) => (
                <>
                    <TellAFriend />
                    <Overview mailbox={mailbox} notes={notes} />
                    <DomainSection mailbox={mailbox} />
                    <RecipientsSection
                        key={address}
                        mailbox={mailbox}
                        address={address}
                        ref={fromMailApp ? scrollIntoView : undefined}
                    />
                    <UsageSection mailbox={mailbox} />
                    <RemoveSection mailbox={mailbox} />
                </>
            )}
        </WithMailbox>
    )
}
