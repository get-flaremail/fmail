import * as z from 'zod/mini';
import { type ApiErrorCode, type DeviceId, type EnrollRequest, type MailboxPatch, type Settings } from '../shared/contract.ts';
import { HttpError } from './http.ts';
export interface MailEndpoint {
    url: string;
    token: string;
}
export type MailErrorCode = ApiErrorCode | 'worker_limit' | 'unreachable';
export declare class MailError extends HttpError {
    readonly code: MailErrorCode;
    constructor(input: {
        status: number;
        code: MailErrorCode;
        message: string;
    });
}
export declare function mailClient(userAgent: string | undefined): {
    health: (url: string) => Promise<{
        app: "cloudflare-mail";
        version: number;
        web: string | null;
    }>;
    enroll: (url: string, secret: string, device: EnrollRequest) => Promise<{
        deviceId: string & z.core.$brand<"DeviceId">;
        token: string;
    }>;
    status: ({ url, token }: MailEndpoint) => Promise<{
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
    settings: ({ url, token }: MailEndpoint) => Promise<{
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
    saveSettings: ({ url, token }: MailEndpoint, settings: Settings) => Promise<{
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
    me: ({ url, token }: MailEndpoint) => Promise<{
        id: string & z.core.$brand<"UserId">;
        name: string;
        role: "owner" | "member";
        addresses: string[];
        deviceId: string & z.core.$brand<"DeviceId">;
        username?: string | null | undefined;
        hasPassword?: boolean | undefined;
    }>;
    copies: ({ url, token }: MailEndpoint) => Promise<{
        key: string;
        to: string;
        refused: boolean;
    }[]>;
    changeMailbox: ({ url, token }: MailEndpoint, patch: MailboxPatch) => Promise<{
        domains: string[];
        otherMail: "keep" | "refuse";
    }>;
    eraseFiles: ({ url, token }: MailEndpoint) => Promise<{
        deleted: number;
        done: boolean;
    }>;
    makeCode: ({ url, token }: MailEndpoint) => Promise<{
        code: string;
        expiresAt: number;
    }>;
    devices: ({ url, token }: MailEndpoint) => Promise<{
        id: string & z.core.$brand<"DeviceId">;
        name: string;
        platform: string;
        createdAt: number;
        lastSeenAt: number;
        current: boolean;
        push: boolean;
        pushPreview: boolean;
        pushExcerpt?: boolean | undefined;
        userId?: (string & z.core.$brand<"UserId">) | undefined;
    }[]>;
    removeDevice: ({ url, token }: MailEndpoint, id: DeviceId) => Promise<void>;
};
export type MailClient = ReturnType<typeof mailClient>;
