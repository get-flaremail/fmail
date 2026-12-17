import type { Settings } from '../shared/contract.ts';
import type { Account, AccountId, Zone, ZoneId } from './cloudflare/api.ts';
import type { PermissionId } from './cloudflare/permissions.ts';
export declare const STEPS: readonly [{
    readonly id: "credential";
    readonly title: "Check the API token";
}, {
    readonly id: "account";
    readonly title: "Choose the account";
}, {
    readonly id: "domains";
    readonly title: "Choose the domain";
}, {
    readonly id: "bucket";
    readonly title: "Create storage for mail";
}, {
    readonly id: "worker";
    readonly title: "Install the mail Worker";
}, {
    readonly id: "url";
    readonly title: "Publish the Worker on workers.dev";
}, {
    readonly id: "device";
    readonly title: "Connect this device";
}, {
    readonly id: "routing";
    readonly title: "Turn on Email Routing";
}, {
    readonly id: "sending";
    readonly title: "Turn on sending";
}, {
    readonly id: "rules";
    readonly title: "Deliver all mail to the mailbox";
}];
export type StepId = (typeof STEPS)[number]['id'];
export interface ZoneRef {
    id: ZoneId;
    name: string;
}
export type ZoneOption = {
    kind: 'ready';
    zone: Zone;
} | {
    kind: 'pending';
    zone: Zone;
} | {
    kind: 'notFullDns';
    zone: Zone;
} | {
    kind: 'notCovered';
    zone: Zone;
} | {
    kind: 'otherProvider';
    zone: Zone;
    provider: string;
};
export type RuleCurrent = {
    kind: 'forward';
    to: string[];
} | {
    kind: 'worker';
    name: string;
};
export type SetupProblem = {
    kind: 'credentialInvalid';
    message: string;
} | {
    kind: 'tokenMissing';
} | {
    kind: 'missingPermission';
    permission: PermissionId;
} | {
    kind: 'chooseAccount';
    accounts: Account[];
} | {
    kind: 'noDomains';
    accountId: AccountId;
} | {
    kind: 'chooseDomain';
    accountId: AccountId;
    zones: ZoneOption[];
} | {
    kind: 'r2Off';
    accountId: AccountId;
} | {
    kind: 'otherMailProvider';
    accountId: AccountId;
    zone: ZoneRef;
    provider: string;
} | {
    kind: 'routingFailed';
    accountId: AccountId;
    zone: ZoneRef;
    message: string;
} | {
    kind: 'existingCatchAll';
    zone: ZoneRef;
    current: RuleCurrent;
    seen: string;
} | {
    kind: 'sendingFailed';
    zone: ZoneRef;
    message: string;
} | {
    kind: 'mailboxGone';
    workerName: string;
} | {
    kind: 'removalUnfinished';
    removal: Removal;
} | {
    kind: 'unexpected';
    message: string;
};
export type SetupWait = {
    kind: 'offline';
} | {
    kind: 'rateLimited';
} | {
    kind: 'workerLimit';
    resetsAt: number;
} | {
    kind: 'serviceLimit';
    resetsAt: number;
} | {
    kind: 'workerStarting';
} | {
    kind: 'routingStarting';
    domain: string;
} | {
    kind: 'bucketNameBlocked';
    until: number;
};
export type SetupNote = {
    kind: 'verifiedOnly';
} | {
    kind: 'sendingSkipped';
    domains: string[];
};
export interface Mailbox {
    url: string;
    accountId: AccountId;
    workerName: string;
    bucket: string;
    domains: DomainChoice[];
}
export type SetupStatus = {
    kind: 'idle';
} | {
    kind: 'running';
    step: StepId;
} | {
    kind: 'waiting';
    step: StepId;
    wait: SetupWait;
} | {
    kind: 'blocked';
    step: StepId;
    problem: SetupProblem;
} | {
    kind: 'done';
    notes: SetupNote[];
    mailbox: Mailbox;
};
export interface DomainChoice {
    zoneId: ZoneId;
    name: string;
}
export type RuleDecision = {
    kind: 'app';
} | {
    kind: 'appAndForward';
    to: string;
};
export interface CatchAllApproval {
    zoneId: ZoneId;
    seen: string;
    decision: RuleDecision;
}
export interface RemoveChoices {
    deleteMail: boolean;
    removeSending: boolean;
}
export interface Removal {
    mailbox: Mailbox;
    choices: RemoveChoices;
    replaced: Settings['replacedRules'];
}
export type SetupStage = {
    kind: 'installing';
} | {
    kind: 'installed';
} | {
    kind: 'removing';
    removal: Removal;
};
export interface SetupChoices {
    accountId: AccountId | null;
    domains: DomainChoice[];
    workerName: string | null;
    stage: SetupStage;
    sending: boolean | null;
    catchAll: CatchAllApproval | null;
    rulesChangedAt: number;
}
export declare const INITIAL_SETUP: SetupChoices;
export type StopReason = {
    kind: 'problem';
    problem: SetupProblem;
} | {
    kind: 'wait';
    wait: SetupWait;
    retryInMs: number;
};
export declare class SetupStop extends Error {
    readonly reason: StopReason;
    constructor(reason: StopReason);
}
export declare const needsUser: (problem: SetupProblem) => SetupStop;
export declare const retryLater: (wait: SetupWait, retryInMs: number) => SetupStop;
