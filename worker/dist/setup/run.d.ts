import { type SetupHost } from './host.ts';
import { type Mailbox, type SetupStatus, type StepId } from './model.ts';
export interface SetupState {
    status: SetupStatus;
    done: StepId[];
}
export declare function createSetup(host: SetupHost): {
    run: () => Promise<void>;
    stop: () => void;
    reset: () => void;
    getState: () => SetupState;
    subscribe: (listener: () => void) => () => void;
    context: {
        host: SetupHost;
        cf: import("./cloudflare/request.ts").CloudflareTransport;
        mail: {
            health: (url: string) => Promise<{
                app: "cloudflare-mail";
                version: number;
                web: string | null;
            }>;
            enroll: (url: string, secret: string, device: import("../shared/contract.ts").EnrollRequest) => Promise<{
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
        waiting: (wait: import("./model.ts").SetupWait | null) => void;
    };
};
export type Setup = ReturnType<typeof createSetup>;
export declare function locateMailbox(host: SetupHost, mailbox: Mailbox): Promise<Mailbox | null>;
export declare function upgradeInstalledWorker(host: SetupHost, mailbox: Mailbox): Promise<void>;
