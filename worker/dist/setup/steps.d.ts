import type { Health } from '../shared/contract.ts';
import * as api from './cloudflare/api.ts';
import { type SetupContext } from './host.ts';
import { type MailEndpoint } from './mail.ts';
import { type DomainChoice } from './model.ts';
export declare function checkCredential(ctx: SetupContext): Promise<{
    id: string & import("zod/mini").$brand<"AccountId">;
    name: string;
}[]>;
export declare const checkPlan: (ctx: SetupContext, accountId: api.AccountId) => Promise<api.WorkersPlan>;
export declare function chooseAccount(ctx: SetupContext, accounts: api.Account[]): string & import("zod/mini").$brand<"AccountId">;
export declare function listMailboxes(ctx: SetupContext, accountId: api.AccountId): Promise<{
    workerName: string;
    bucket: string;
}[]>;
export declare function chooseDomains(ctx: SetupContext, accountId: api.AccountId): Promise<DomainChoice[]>;
export interface MailboxChoice {
    workerName: string;
    bucket: string;
    installed: boolean;
}
export declare function findMailbox(ctx: SetupContext, accountId: api.AccountId, domains: DomainChoice[]): Promise<MailboxChoice>;
export declare function ensureBucket(ctx: SetupContext, accountId: api.AccountId, name: string): Promise<void>;
export declare function ensureWorker(ctx: SetupContext, accountId: api.AccountId, mailbox: MailboxChoice): Promise<string>;
export declare function ensureUrl(ctx: SetupContext, accountId: api.AccountId, workerName: string): Promise<string>;
export declare function workerHealth(ctx: SetupContext, url: string, timeoutMs: number): Promise<{
    app: "cloudflare-mail";
    version: number;
    web: string | null;
}>;
export interface Install {
    accountId: api.AccountId;
    workerName: string;
    bucket: string;
    url: string;
}
export declare function upgradeWorker(ctx: SetupContext, install: Install, health: Health): Promise<void>;
export declare function connect(ctx: SetupContext, install: Install): Promise<MailEndpoint>;
export declare function ensureDevice(ctx: SetupContext, install: Install): Promise<MailEndpoint>;
export declare function ensureRouting(ctx: SetupContext, accountId: api.AccountId, domain: DomainChoice): Promise<void>;
export declare function ensureSending(ctx: SetupContext, accountId: api.AccountId, domain: DomainChoice): Promise<boolean>;
export declare function ensureRules(ctx: SetupContext, endpoint: MailEndpoint, workerName: string, domain: DomainChoice): Promise<void>;
export declare function tellDomains(ctx: SetupContext, endpoint: MailEndpoint, domains: DomainChoice[]): Promise<void>;
export declare function isVerifiedOnly(ctx: SetupContext, accountId: api.AccountId): Promise<boolean>;
