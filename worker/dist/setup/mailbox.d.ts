import type { WorkerBinding } from './cloudflare/api.ts';
export declare const MAILBOX_NAME_PATTERN = "fmail-(?:[a-z0-9-]{1,30}-)?[a-z0-9]{10}|cloudflare-mail(?:-\\d+)?";
export declare const MAILBOX_NAME: RegExp;
export declare function mailboxOf(workerName: string, settings: {
    bindings: WorkerBinding[];
} | null): {
    workerName: string;
    bucket: string;
} | null;
