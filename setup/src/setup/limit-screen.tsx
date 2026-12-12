import { Card } from '@/setup/parts.tsx'

const PHONE_APP = 'https://flaremail.app/'

export function LimitScreen({ resetsAt }: { resetsAt: number }) {
    const time = new Date(resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    return (
        <Card title="Setup is busy today">
            <p>
                The setup service has used up its requests for today. It works again at {time}, at
                midnight UTC. Mailboxes that are set up already are not affected.
            </p>
            <p>Two other ways work now:</p>
            <ul className="flex list-disc flex-col gap-2 pl-5">
                <li>
                    The{' '}
                    <a
                        href={PHONE_APP}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent hover:underline"
                    >
                        FlareMail phone app
                    </a>{' '}
                    sets up a mailbox by itself.
                </li>
                <li>
                    Setup runs on your own computer too. Download the setup app's source, then run{' '}
                    <code className="rounded bg-sunken px-1.5 py-0.5">npm install</code> and{' '}
                    <code className="rounded bg-sunken px-1.5 py-0.5">npm run setup</code> in its
                    folder.
                </li>
            </ul>
        </Card>
    )
}
