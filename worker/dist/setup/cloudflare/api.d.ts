import * as z from 'zod/mini';
import { type CloudflareTransport } from './request.ts';
export declare const accountIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "AccountId", "out">;
export declare const zoneIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "ZoneId", "out">;
export type AccountId = z.infer<typeof accountIdSchema>;
export type ZoneId = z.infer<typeof zoneIdSchema>;
declare const accountSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "AccountId", "out">;
    name: z.ZodMiniString<string>;
}, z.core.$strip>;
export type Account = z.infer<typeof accountSchema>;
export declare const listAccounts: (cf: CloudflareTransport) => Promise<{
    id: string & z.core.$brand<"AccountId">;
    name: string;
}[]>;
declare const zoneSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "ZoneId", "out">;
    name: z.ZodMiniString<string>;
    status: z.ZodMiniString<string>;
    type: z.ZodMiniString<string>;
}, z.core.$strip>;
export type Zone = z.infer<typeof zoneSchema>;
export declare const listZones: (cf: CloudflareTransport, accountId: AccountId) => Promise<{
    id: string & z.core.$brand<"ZoneId">;
    name: string;
    status: string;
    type: string;
}[]>;
export declare const getBucket: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<{
    name: string;
} | null>;
export declare const createBucket: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<{
    name: string;
}>;
export declare const deleteBucket: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<unknown>;
export declare const listBucketKeys: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<string[]>;
export declare const deleteBucketObject: (cf: CloudflareTransport, accountId: AccountId, name: string, key: string) => Promise<unknown>;
export declare const listWorkers: (cf: CloudflareTransport, accountId: AccountId) => Promise<{
    id: string;
    modified_on: string;
}[]>;
declare const bindingSchema: z.ZodMiniObject<{
    type: z.ZodMiniString<string>;
    name: z.ZodMiniString<string>;
    class_name: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
    bucket_name: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
}, z.core.$strip>;
export declare const workerSettingsSchema: z.ZodMiniObject<{
    bindings: z.ZodMiniArray<z.ZodMiniObject<{
        type: z.ZodMiniString<string>;
        name: z.ZodMiniString<string>;
        class_name: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
        bucket_name: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type WorkerBinding = z.infer<typeof bindingSchema>;
export declare const getWorkerSettings: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<{
    bindings: {
        type: string;
        name: string;
        class_name?: string | null | undefined;
        bucket_name?: string | null | undefined;
    }[];
} | null>;
export declare const listWorkerSecrets: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<{
    name: string;
}[]>;
export declare const putWorkerSecret: (cf: CloudflareTransport, accountId: AccountId, workerName: string, secret: {
    name: string;
    text: string;
}) => Promise<unknown>;
export declare function getWorkersSubdomain(cf: CloudflareTransport, accountId: AccountId): Promise<string | null>;
export declare const createWorkersSubdomain: (cf: CloudflareTransport, accountId: AccountId, subdomain: string) => Promise<{
    subdomain: string | null;
}>;
export declare const getWorkerUrlEnabled: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<boolean>;
export declare const enableWorkerUrl: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<{
    enabled: boolean;
}>;
export declare const deleteWorker: (cf: CloudflareTransport, accountId: AccountId, name: string) => Promise<unknown>;
export declare function startFileUpload(cf: CloudflareTransport, accountId: AccountId, name: string, manifest: Record<string, {
    hash: string;
    size: number;
}>): Promise<{
    token: string;
    buckets: string[][];
}>;
declare const routingSchema: z.ZodMiniObject<{
    enabled: z.ZodMiniBoolean<boolean>;
    status: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
}, z.core.$strip>;
export type Routing = z.infer<typeof routingSchema>;
export declare const getEmailRouting: (cf: CloudflareTransport, zoneId: ZoneId) => Promise<{
    enabled: boolean;
    status?: string | null | undefined;
}>;
export declare const enableEmailRouting: (cf: CloudflareTransport, zoneId: ZoneId, name: string) => Promise<unknown>;
declare const actionSchema: z.ZodMiniObject<{
    type: z.ZodMiniString<string>;
    value: z.ZodMiniOptional<z.ZodMiniArray<z.ZodMiniString<string>>>;
}, z.core.$strip>;
declare const ruleSchema: z.ZodMiniObject<{
    id: z.ZodMiniOptional<z.ZodMiniString<string>>;
    name: z.ZodMiniOptional<z.ZodMiniString<string>>;
    enabled: z.ZodMiniBoolean<boolean>;
    matchers: z.ZodMiniArray<z.ZodMiniObject<{
        type: z.ZodMiniString<string>;
        field: z.ZodMiniOptional<z.ZodMiniString<string>>;
        value: z.ZodMiniOptional<z.ZodMiniString<string>>;
    }, z.core.$strip>>;
    actions: z.ZodMiniArray<z.ZodMiniObject<{
        type: z.ZodMiniString<string>;
        value: z.ZodMiniOptional<z.ZodMiniArray<z.ZodMiniString<string>>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type RoutingRule = z.infer<typeof ruleSchema>;
export type RoutingAction = z.infer<typeof actionSchema>;
export interface NewRoutingRule {
    name: string;
    enabled: boolean;
    matchers: {
        type: 'literal';
        field: 'to';
        value: string;
    }[] | {
        type: 'all';
    }[];
    actions: {
        type: 'worker' | 'forward' | 'drop';
        value?: string[];
    }[];
}
export declare const listRoutingRules: (cf: CloudflareTransport, zoneId: ZoneId) => Promise<{
    enabled: boolean;
    matchers: {
        type: string;
        field?: string | undefined;
        value?: string | undefined;
    }[];
    actions: {
        type: string;
        value?: string[] | undefined;
    }[];
    id?: string | undefined;
    name?: string | undefined;
}[]>;
export declare const createRoutingRule: (cf: CloudflareTransport, zoneId: ZoneId, rule: NewRoutingRule) => Promise<{
    enabled: boolean;
    matchers: {
        type: string;
        field?: string | undefined;
        value?: string | undefined;
    }[];
    actions: {
        type: string;
        value?: string[] | undefined;
    }[];
    id?: string | undefined;
    name?: string | undefined;
}>;
export declare const updateRoutingRule: (cf: CloudflareTransport, zoneId: ZoneId, id: string, rule: NewRoutingRule) => Promise<{
    enabled: boolean;
    matchers: {
        type: string;
        field?: string | undefined;
        value?: string | undefined;
    }[];
    actions: {
        type: string;
        value?: string[] | undefined;
    }[];
    id?: string | undefined;
    name?: string | undefined;
}>;
export declare const deleteRoutingRule: (cf: CloudflareTransport, zoneId: ZoneId, id: string) => Promise<unknown>;
export declare const getCatchAll: (cf: CloudflareTransport, zoneId: ZoneId) => Promise<{
    enabled: boolean;
    matchers: {
        type: string;
        field?: string | undefined;
        value?: string | undefined;
    }[];
    actions: {
        type: string;
        value?: string[] | undefined;
    }[];
    id?: string | undefined;
    name?: string | undefined;
}>;
export declare const updateCatchAll: (cf: CloudflareTransport, zoneId: ZoneId, rule: NewRoutingRule) => Promise<{
    enabled: boolean;
    matchers: {
        type: string;
        field?: string | undefined;
        value?: string | undefined;
    }[];
    actions: {
        type: string;
        value?: string[] | undefined;
    }[];
    id?: string | undefined;
    name?: string | undefined;
}>;
declare const destinationSchema: z.ZodMiniObject<{
    id: z.ZodMiniString<string>;
    email: z.ZodMiniString<string>;
    verified: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
}, z.core.$strip>;
export type Destination = z.infer<typeof destinationSchema>;
export declare const listDestinations: (cf: CloudflareTransport, accountId: AccountId) => Promise<{
    id: string;
    email: string;
    verified?: string | null | undefined;
}[]>;
export declare const createDestination: (cf: CloudflareTransport, accountId: AccountId, email: string) => Promise<{
    id: string;
    email: string;
    verified?: string | null | undefined;
}>;
export declare const deleteDestination: (cf: CloudflareTransport, accountId: AccountId, id: string) => Promise<unknown>;
declare const requiredRecordSchema: z.ZodMiniObject<{
    type: z.ZodMiniString<string>;
    name: z.ZodMiniString<string>;
    content: z.ZodMiniString<string>;
    priority: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniNumber<number>>>;
}, z.core.$strip>;
export type RequiredRecord = z.infer<typeof requiredRecordSchema>;
export declare const getRoutingDns: (cf: CloudflareTransport, zoneId: ZoneId) => Promise<{
    type: string;
    name: string;
    content: string;
    priority?: number | null | undefined;
}[]>;
export declare const listSendingDomains: (cf: CloudflareTransport, zoneId: ZoneId) => Promise<{
    id: string;
    name: string;
    enabled: boolean;
}[]>;
export declare const getSendingDns: (cf: CloudflareTransport, zoneId: ZoneId, id: string) => Promise<{
    type: string;
    name: string;
    content: string;
    priority?: number | null | undefined;
}[]>;
export declare const removeSendingDomain: (cf: CloudflareTransport, zoneId: ZoneId, id: string) => Promise<unknown>;
export declare const onboardSendingDomain: (cf: CloudflareTransport, zoneId: ZoneId, name: string) => Promise<{
    id: string;
    name: string;
    enabled: boolean;
}>;
declare const sendingLimitsSchema: z.ZodMiniObject<{
    quota: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniObject<{
        value: z.ZodMiniNumber<number>;
        unit: z.ZodMiniString<string>;
    }, z.core.$strip>>>;
    usage: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniObject<{
        sent: z.ZodMiniNumber<number>;
    }, z.core.$strip>>>;
    recipient_mode: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
}, z.core.$strip>;
export type SendingLimits = z.infer<typeof sendingLimitsSchema>;
export declare const getSendingLimits: (cf: CloudflareTransport, accountId: AccountId) => Promise<{
    quota?: {
        value: number;
        unit: string;
    } | null | undefined;
    usage?: {
        sent: number;
    } | null | undefined;
    recipient_mode?: string | null | undefined;
}>;
export type WorkersPlan = 'free' | 'paid';
export declare function getWorkersPlan(cf: CloudflareTransport, accountId: AccountId): Promise<WorkersPlan>;
declare const dnsRecordSchema: z.ZodMiniObject<{
    id: z.ZodMiniString<string>;
    type: z.ZodMiniString<string>;
    name: z.ZodMiniString<string>;
    content: z.ZodMiniString<string>;
    priority: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniNumber<number>>>;
}, z.core.$strip>;
export type DnsRecord = z.infer<typeof dnsRecordSchema>;
export declare const listDnsRecords: (cf: CloudflareTransport, zoneId: ZoneId, filter: {
    type?: string;
    name: string;
}) => Promise<{
    id: string;
    type: string;
    name: string;
    content: string;
    priority?: number | null | undefined;
}[]>;
export declare const listDnsRecordsOfType: (cf: CloudflareTransport, zoneId: ZoneId, type: "MX" | "TXT") => Promise<{
    id: string;
    type: string;
    name: string;
    content: string;
    priority?: number | null | undefined;
}[]>;
export declare const createDnsRecord: (cf: CloudflareTransport, zoneId: ZoneId, record: RequiredRecord) => Promise<{
    id: string;
    type: string;
    name: string;
    content: string;
    priority?: number | null | undefined;
}>;
export declare const deleteDnsRecord: (cf: CloudflareTransport, zoneId: ZoneId, id: string) => Promise<unknown>;
export interface AccountUsage {
    r2Bytes: number;
    dbBytes: number;
    workerRequests: number;
    rowsRead: number;
    rowsWritten: number;
}
export declare function getAccountUsage(cf: CloudflareTransport, accountId: AccountId, now: Date): Promise<AccountUsage>;
export {};
