import type { Account } from '@flaremail/worker/setup/cloudflare/api'
import { DASHBOARD, PERMISSIONS } from '@flaremail/worker/setup/cloudflare/permissions'
import {
    INITIAL_SETUP,
    type RuleCurrent,
    type RuleDecision,
    type SetupProblem,
    type ZoneRef,
} from '@flaremail/worker/setup/model'
import { APP_NAME } from '@flaremail/worker/setup/names'
import { useQueryClient } from '@tanstack/react-query'
import { PrimaryButton, QuietButton } from '#ui/button.tsx'
import { choose, currentChoices, runSetup } from '@/lib/host.ts'
import { forgetToken, sessionKey } from '@/lib/session.ts'
import { FinishRemoving } from '@/manage/remove.tsx'
import { DomainPicker } from '@/setup/domain-picker.tsx'
import { Actions, Card, OutLink } from '@/setup/parts.tsx'

function NewTokenButton() {
    const queryClient = useQueryClient()
    return (
        <PrimaryButton
            onClick={async () => {
                await forgetToken()
                await queryClient.invalidateQueries({ queryKey: sessionKey })
            }}
        >
            Enter a new token
        </PrimaryButton>
    )
}

const chooseAnotherDomain = () => choose({ domains: [], sending: null, catchAll: null })

function describeCurrent(current: RuleCurrent) {
    switch (current.kind) {
        case 'forward':
            return `forwarded to ${current.to.join(', ')}`
        case 'worker':
            return `delivered to the Worker “${current.name}”`
        default: {
            const exhaustive: never = current
            return exhaustive
        }
    }
}

function ExistingCatchAll({
    zone,
    current,
    seen,
}: {
    zone: ZoneRef
    current: RuleCurrent
    seen: string
}) {
    const decide = (decision: RuleDecision) =>
        choose({ catchAll: { zoneId: zone.id, seen, decision } })
    const [forwardTo] = current.kind === 'forward' && current.to.length === 1 ? current.to : []
    return (
        <Card title={`${zone.name} has a catch-all rule`}>
            <p>
                Today, mail for the addresses at {zone.name} that have no rule of their own is{' '}
                {describeCurrent(current)}. The mailbox needs the catch-all, so that all of the
                domain's mail comes to it.
            </p>
            <Actions>
                <PrimaryButton onClick={() => decide({ kind: 'app' })}>
                    Deliver it to the mailbox
                </PrimaryButton>
                {forwardTo ? (
                    <QuietButton
                        multiline={true}
                        onClick={() => decide({ kind: 'appAndForward', to: forwardTo })}
                    >
                        Deliver it to the mailbox, and keep forwarding mail for other addresses to{' '}
                        {forwardTo}
                    </QuietButton>
                ) : null}
                <QuietButton onClick={chooseAnotherDomain}>Choose another domain</QuietButton>
            </Actions>
        </Card>
    )
}

function AccountList({ accounts }: { accounts: Account[] }) {
    return (
        <Card title="Choose the account">
            <p>The token gives access to several accounts. Mail is set up in one of them.</p>
            <ul className="flex flex-col gap-2">
                {accounts.map((account) => (
                    <li key={account.id}>
                        <button
                            type="button"
                            className="w-full rounded-xl bg-sunken px-4 py-3 text-left hover:bg-hover"
                            onClick={() =>
                                choose({
                                    accountId: account.id,
                                    domains: [],
                                    sending: null,
                                    catchAll: null,
                                })
                            }
                        >
                            {account.name}
                        </button>
                    </li>
                ))}
            </ul>
        </Card>
    )
}

export function ProblemCard({ problem }: { problem: SetupProblem }) {
    switch (problem.kind) {
        case 'credentialInvalid':
            return (
                <Card title="The token is not valid">
                    <p>{problem.message}</p>
                    <Actions>
                        <NewTokenButton />
                    </Actions>
                </Card>
            )
        case 'tokenMissing':
            return (
                <Card title="Enter your API token again">
                    <p>
                        This browser has no Cloudflare API token anymore. Your mail is safe in your
                        account.
                    </p>
                    <Actions>
                        <NewTokenButton />
                    </Actions>
                </Card>
            )
        case 'missingPermission':
            return (
                <Card title="A permission is missing">
                    <p>
                        The token needs the “{PERMISSIONS[problem.permission].label}” permission.
                        Add it to the token in the dashboard, or create a new token with all the
                        permissions that setup needs.
                    </p>
                    <Actions>
                        <NewTokenButton />
                        <QuietButton onClick={runSetup}>Check again</QuietButton>
                    </Actions>
                </Card>
            )
        case 'chooseAccount':
            return <AccountList accounts={problem.accounts} />
        case 'noDomains':
            return (
                <Card title="Add a domain to Cloudflare">
                    <p>
                        {APP_NAME} needs a domain that uses Cloudflare DNS. Add one in the
                        dashboard, then come back here.
                    </p>
                    <Actions>
                        <OutLink look="primary" href={DASHBOARD.addDomain(problem.accountId)}>
                            Add a domain
                        </OutLink>
                        <QuietButton onClick={runSetup}>Check again</QuietButton>
                    </Actions>
                </Card>
            )
        case 'chooseDomain':
            return <DomainPicker accountId={problem.accountId} zones={problem.zones} />
        case 'r2Off':
            return (
                <Card title="Turn on R2">
                    <p>
                        The mailbox keeps your mail in R2, which must be turned on once in the
                        dashboard. Cloudflare asks you to confirm a subscription there. Up to 10 GB
                        a month is free.
                    </p>
                    <Actions>
                        <OutLink look="primary" href={DASHBOARD.r2(problem.accountId)}>
                            Open R2
                        </OutLink>
                        <QuietButton onClick={runSetup}>Check again</QuietButton>
                    </Actions>
                </Card>
            )
        case 'otherMailProvider':
            return (
                <Card title={`Mail for ${problem.zone.name} goes to ${problem.provider}`}>
                    <p>
                        Its MX records point to {problem.provider}. Setup does not change the
                        records of another provider. Choose another domain, or remove these records
                        in the dashboard and check again.
                    </p>
                    <Actions>
                        <PrimaryButton onClick={chooseAnotherDomain}>
                            Choose another domain
                        </PrimaryButton>
                        <OutLink
                            look="quiet"
                            href={DASHBOARD.dns(problem.accountId, problem.zone.name)}
                        >
                            Open the DNS records
                        </OutLink>
                        <QuietButton onClick={runSetup}>Check again</QuietButton>
                    </Actions>
                </Card>
            )
        case 'routingFailed':
            return (
                <Card title={`Email Routing is not ready for ${problem.zone.name}`}>
                    <p>{problem.message}</p>
                    <Actions>
                        <OutLink
                            look="primary"
                            href={DASHBOARD.emailRouting(problem.accountId, problem.zone.name)}
                        >
                            Open Email Routing
                        </OutLink>
                        <QuietButton onClick={runSetup}>Try again</QuietButton>
                    </Actions>
                </Card>
            )
        case 'existingCatchAll':
            return (
                <ExistingCatchAll
                    zone={problem.zone}
                    current={problem.current}
                    seen={problem.seen}
                />
            )
        case 'sendingFailed':
            return (
                <Card title={`Sending could not be turned on for ${problem.zone.name}`}>
                    <p>{problem.message}</p>
                    <Actions>
                        <PrimaryButton onClick={runSetup}>Try again</PrimaryButton>
                        <QuietButton onClick={() => choose({ sending: false })}>
                            Receive only for now
                        </QuietButton>
                    </Actions>
                </Card>
            )
        case 'mailboxGone':
            return (
                <Card title="The mailbox is gone">
                    <p>
                        The mail Worker “{problem.workerName}” is no longer in your account. Setup
                        does not make it again by itself.
                    </p>
                    <Actions>
                        <PrimaryButton
                            onClick={() =>
                                choose({ ...INITIAL_SETUP, accountId: currentChoices().accountId })
                            }
                        >
                            Set up a new mailbox
                        </PrimaryButton>
                    </Actions>
                </Card>
            )
        case 'removalUnfinished':
            return <FinishRemoving removal={problem.removal} />
        case 'unexpected':
            return (
                <Card title="Something went wrong">
                    <p>{problem.message}</p>
                    <Actions>
                        <PrimaryButton onClick={runSetup}>Try again</PrimaryButton>
                    </Actions>
                </Card>
            )
        default: {
            const exhaustive: never = problem
            return exhaustive
        }
    }
}
