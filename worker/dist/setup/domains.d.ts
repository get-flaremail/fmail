import type { Settings } from '../shared/contract.ts';
import * as api from './cloudflare/api.ts';
import { type RecordCheck } from './dns-check.ts';
import type { SetupContext } from './host.ts';
import type { MailEndpoint } from './mail.ts';
import type { DomainChoice, Mailbox, RuleCurrent, SetupChoices, ZoneRef } from './model.ts';
export type Target = {
    kind: 'app';
} | {
    kind: 'worker';
    name: string;
} | {
    kind: 'forward';
    to: string[];
} | {
    kind: 'drop';
} | {
    kind: 'off';
};
export interface AddressRule {
    id: string;
    address: string;
    target: Target;
    rule: api.RoutingRule;
}
export interface Domain {
    zone: ZoneRef;
    receiving: boolean;
    addresses: AddressRule[];
    catchAll: {
        target: Target;
        rule: api.RoutingRule;
    };
    sending: {
        id: string;
        enabled: boolean;
    } | null;
    replaced: Settings['replacedRules'];
    copies: Settings['forwardCopies'];
}
export declare class ExistingRuleError extends Error {
    readonly subject: string;
    readonly target: Target;
    constructor(subject: string, target: Target);
}
export declare class OtherProviderError extends Error {
    readonly zone: ZoneRef;
    readonly provider: string;
    constructor(zone: ZoneRef, provider: string);
}
export type Takeover = {
    kind: 'app';
} | {
    kind: 'appAndForward';
    to: string;
};
export declare function workerNamedBy(rule: api.RoutingRule): string | null;
export declare function targetOf(rule: api.RoutingRule, workerName: string | null): Target;
export declare function busyOf(rule: api.RoutingRule, workerName: string | null): RuleCurrent | null;
export declare const seenOf: (rule: api.RoutingRule) => string;
export declare function providerOf(ctx: SetupContext, zone: ZoneRef): Promise<string | null>;
export declare function turnOnReceiving(ctx: SetupContext, zone: ZoneRef): Promise<void>;
export declare function turnOnSending(ctx: SetupContext, zone: ZoneRef): Promise<void>;
export declare function keepReplacedRule(ctx: SetupContext, endpoint: MailEndpoint, { key, rule, copyTo }: {
    key: string;
    rule: api.RoutingRule;
    copyTo: string | null;
}): Promise<void>;
export declare function restoredRule(rule: Settings['replacedRules'][string] | undefined): {
    enabled: boolean;
    actions: {
        type: "worker" | "forward" | "drop";
        value?: string[];
    }[];
} | null;
export declare function takeCatchAll(ctx: SetupContext, endpoint: MailEndpoint, input: {
    zone: ZoneRef;
    rule: api.RoutingRule;
    workerName: string;
    copyTo: string | null;
}): Promise<void>;
export interface DomainRecords {
    receiving: RecordCheck[];
    sending: RecordCheck[];
}
export declare function loadRecords(ctx: SetupContext, domain: Domain): Promise<DomainRecords>;
export declare function loadDomain(ctx: SetupContext, mailbox: Mailbox, endpoint: MailEndpoint, zone: DomainChoice): Promise<Domain>;
export declare function deliverAllMail(ctx: SetupContext, mailbox: Mailbox, endpoint: MailEndpoint, input: {
    domain: Domain;
    takeover: Takeover | null;
}): Promise<void>;
export declare function fixSending(ctx: SetupContext, domain: Domain, records: RecordCheck[]): Promise<void>;
export declare const RULE_SETTLE_MS = 60000;
export declare function settleDelay(input: {
    choices: SetupChoices;
    ownDomains: readonly string[];
    email: string;
    now: number;
}): number;
export declare function addDestination(ctx: SetupContext, input: {
    accountId: api.AccountId;
    email: string;
    ownDomains: readonly string[];
}): Promise<void>;
export declare function removeDestination(ctx: SetupContext, accountId: api.AccountId, id: string): Promise<void>;
