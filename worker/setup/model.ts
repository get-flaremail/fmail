import type { Settings } from '../shared/contract.ts'
import type { Account, AccountId, Zone, ZoneId } from './cloudflare/api.ts'
import type { PermissionId } from './cloudflare/permissions.ts'

export const STEPS = [
    { id: 'credential', title: 'Check the API token' },
    { id: 'account', title: 'Choose the account' },
    { id: 'domains', title: 'Choose the domain' },
    { id: 'bucket', title: 'Create storage for mail' },
    { id: 'worker', title: 'Install the mail Worker' },
    { id: 'url', title: 'Publish the Worker on workers.dev' },
    { id: 'device', title: 'Connect this device' },
    { id: 'routing', title: 'Turn on Email Routing' },
    { id: 'sending', title: 'Turn on sending' },
    { id: 'rules', title: 'Deliver all mail to the mailbox' },
] as const

export type StepId = (typeof STEPS)[number]['id']

export interface ZoneRef {
    id: ZoneId
    name: string
}

export type ZoneOption =
    | { kind: 'ready'; zone: Zone }
    | { kind: 'pending'; zone: Zone }
    | { kind: 'notFullDns'; zone: Zone }
    | { kind: 'notCovered'; zone: Zone }
    | { kind: 'otherProvider'; zone: Zone; provider: string }

export type RuleCurrent = { kind: 'forward'; to: string[] } | { kind: 'worker'; name: string }

export type SetupProblem =
    | { kind: 'credentialInvalid'; message: string }
    | { kind: 'tokenMissing' }
    | { kind: 'missingPermission'; permission: PermissionId }
    | { kind: 'chooseAccount'; accounts: Account[] }
    | { kind: 'noDomains'; accountId: AccountId }
    | { kind: 'chooseDomain'; accountId: AccountId; zones: ZoneOption[] }
    | { kind: 'r2Off'; accountId: AccountId }
    | { kind: 'otherMailProvider'; accountId: AccountId; zone: ZoneRef; provider: string }
    | { kind: 'routingFailed'; accountId: AccountId; zone: ZoneRef; message: string }
    | { kind: 'existingCatchAll'; zone: ZoneRef; current: RuleCurrent; seen: string }
    | { kind: 'sendingFailed'; zone: ZoneRef; message: string }
    | { kind: 'mailboxGone'; workerName: string }
    | { kind: 'removalUnfinished'; removal: Removal }
    | { kind: 'unexpected'; message: string }

export type SetupWait =
    | { kind: 'offline' }
    | { kind: 'rateLimited' }
    | { kind: 'workerLimit'; resetsAt: number }
    | { kind: 'serviceLimit'; resetsAt: number }
    | { kind: 'workerStarting' }
    | { kind: 'routingStarting'; domain: string }
    | { kind: 'bucketNameBlocked'; until: number }

export type SetupNote = { kind: 'verifiedOnly' } | { kind: 'sendingSkipped'; domains: string[] }

export interface Mailbox {
    url: string
    accountId: AccountId
    workerName: string
    bucket: string
    domains: DomainChoice[]
}

export type SetupStatus =
    | { kind: 'idle' }
    | { kind: 'running'; step: StepId }
    | { kind: 'waiting'; step: StepId; wait: SetupWait }
    | { kind: 'blocked'; step: StepId; problem: SetupProblem }
    | { kind: 'done'; notes: SetupNote[]; mailbox: Mailbox }

export interface DomainChoice {
    zoneId: ZoneId
    name: string
}

export type RuleDecision = { kind: 'app' } | { kind: 'appAndForward'; to: string }

export interface CatchAllApproval {
    zoneId: ZoneId
    seen: string
    decision: RuleDecision
}

export interface RemoveChoices {
    deleteMail: boolean
    removeSending: boolean
}

export interface Removal {
    mailbox: Mailbox
    choices: RemoveChoices
    replaced: Settings['replacedRules']
}

export type SetupStage =
    | { kind: 'installing' }
    | { kind: 'installed' }
    | { kind: 'removing'; removal: Removal }

export interface SetupChoices {
    accountId: AccountId | null
    domains: DomainChoice[]
    workerName: string | null
    stage: SetupStage
    sending: boolean | null
    catchAll: CatchAllApproval | null
    rulesChangedAt: number
}

export const INITIAL_SETUP: SetupChoices = {
    accountId: null,
    domains: [],
    workerName: null,
    stage: { kind: 'installing' },
    sending: null,
    catchAll: null,
    rulesChangedAt: 0,
}

export type StopReason =
    | { kind: 'problem'; problem: SetupProblem }
    | { kind: 'wait'; wait: SetupWait; retryInMs: number }

export class SetupStop extends Error {
    readonly reason: StopReason

    constructor(reason: StopReason) {
        super(
            `Setup stopped: ${reason.kind === 'problem' ? reason.problem.kind : reason.wait.kind}`
        )
        this.name = 'SetupStop'
        this.reason = reason
    }
}

export const needsUser = (problem: SetupProblem) => new SetupStop({ kind: 'problem', problem })

export const retryLater = (wait: SetupWait, retryInMs: number) =>
    new SetupStop({ kind: 'wait', wait, retryInMs })
