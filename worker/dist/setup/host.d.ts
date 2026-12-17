import type { EnrollRequest, Health } from '../shared/contract.ts';
import type { AccountId } from './cloudflare/api.ts';
import type { CloudflareTransport } from './cloudflare/request.ts';
import { type MailClient } from './mail.ts';
import type { SetupChoices, SetupWait } from './model.ts';
export interface SetupHost {
    cloudflare: CloudflareTransport;
    choices: {
        get: () => SetupChoices;
        update: (patch: Partial<SetupChoices>) => void;
    };
    device: {
        read: () => Promise<string | null>;
        save: (token: string, url: string) => Promise<void>;
    };
    deviceInfo: EnrollRequest;
    release: {
        worker: number;
        web: string | null;
    };
    uploadWorker: (upload: {
        accountId: AccountId;
        name: string;
        bucket: string;
        firstInstall: boolean;
    }) => Promise<void>;
    workerUrl?: (worker: {
        name: string;
        subdomain: string;
    }) => string;
    randomBytes: (length: number) => Uint8Array;
    sha256Hex: (text: string) => Promise<string>;
    userAgent?: string;
    health?: (url: string) => Promise<Health>;
    runner?: (run: () => Promise<void>) => Promise<void>;
}
export interface SetupContext {
    host: SetupHost;
    cf: CloudflareTransport;
    mail: MailClient;
    waiting: (wait: SetupWait | null) => void;
}
export declare function contextOf(host: SetupHost, waiting?: SetupContext['waiting']): {
    host: SetupHost;
    cf: CloudflareTransport;
    mail: {
        health: (url: string) => Promise<{
            app: "cloudflare-mail";
            version: number;
            web: string | null;
        }>;
        enroll: (url: string, secret: string, device: EnrollRequest) => Promise<{
            deviceId: string & import("zod/mini").$brand<"DeviceId">;
            token: string;
        }>;
        status: ({ url, token }: import("./mail.ts").MailEndpoint) => Promise<{
            app: "cloudflare-mail";
            version: number;
            schema: number;
            storage: {
                r2Bytes: number;
                dbBytes: number;
            };
            inboxUnread: number;
            unreadByAddress: Record<string, number>;
            changes: number;
            unreadByLabel: Record<string, number>;
            otherUnread: number;
            drafts?: number | undefined;
            draftChanges?: number | undefined;
        }>;
        settings: ({ url, token }: import("./mail.ts").MailEndpoint) => Promise<{
            signatures: Record<string, string>;
            names: Record<string, string>;
            forwardCopies: Record<string, string>;
            replacedRules: Record<string, {
                enabled: boolean;
                actions: {
                    type: string;
                    value?: string[] | undefined;
                }[];
            }>;
            addresses: string[];
        }>;
        saveSettings: ({ url, token }: import("./mail.ts").MailEndpoint, settings: import("../shared/contract.ts").Settings) => Promise<{
            signatures: Record<string, string>;
            names: Record<string, string>;
            forwardCopies: Record<string, string>;
            replacedRules: Record<string, {
                enabled: boolean;
                actions: {
                    type: string;
                    value?: string[] | undefined;
                }[];
            }>;
            addresses: string[];
        }>;
        me: ({ url, token }: import("./mail.ts").MailEndpoint) => Promise<{
            id: string & import("zod/mini").$brand<"UserId">;
            name: string;
            role: "owner" | "member";
            addresses: string[];
            deviceId: string & import("zod/mini").$brand<"DeviceId">;
            username?: string | null | undefined;
            hasPassword?: boolean | undefined;
        }>;
        copies: ({ url, token }: import("./mail.ts").MailEndpoint) => Promise<{
            key: string;
            to: string;
            refused: boolean;
        }[]>;
        changeMailbox: ({ url, token }: import("./mail.ts").MailEndpoint, patch: import("../shared/contract.ts").MailboxPatch) => Promise<{
            domains: string[];
            otherMail: "keep" | "refuse";
        }>;
        eraseFiles: ({ url, token }: import("./mail.ts").MailEndpoint) => Promise<{
            deleted: number;
            done: boolean;
        }>;
        makeCode: ({ url, token }: import("./mail.ts").MailEndpoint) => Promise<{
            code: string;
            expiresAt: number;
        }>;
        devices: ({ url, token }: import("./mail.ts").MailEndpoint) => Promise<{
            id: string & import("zod/mini").$brand<"DeviceId">;
            name: string;
            platform: string;
            createdAt: number;
            lastSeenAt: number;
            current: boolean;
            push: boolean;
            pushPreview: boolean;
            pushExcerpt?: boolean | undefined;
            userId?: (string & import("zod/mini").$brand<"UserId">) | undefined;
        }[]>;
        removeDevice: ({ url, token }: import("./mail.ts").MailEndpoint, id: import("../shared/contract.ts").DeviceId) => Promise<void>;
    };
    waiting: (wait: SetupWait | null) => void;
};
export declare function randomToken(host: SetupHost, byteLength?: number): string;
export declare const workerUrlOf: (host: SetupHost, worker: {
    name: string;
    subdomain: string;
}) => string;
