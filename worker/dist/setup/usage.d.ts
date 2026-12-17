import type { AccountUsage, WorkersPlan } from './cloudflare/api.ts';
export declare const FREE: {
    readonly r2Bytes: 10000000000;
    readonly dbBytes: 5000000000;
    readonly workerRequests: 100000;
    readonly rowsRead: 5000000;
    readonly rowsWritten: 100000;
};
export declare const WARN_AT = 0.8;
export declare function nextReset(now: Date): Date;
type Storage = {
    r2Bytes: number;
    dbBytes: number;
};
export declare function storageOf(account: Storage | undefined, mailbox: Storage | undefined): Storage | undefined;
export type UsageAlert = {
    kind: 'workerLimit';
} | {
    kind: 'rowsWritten';
} | {
    kind: 'rowsRead';
} | {
    kind: 'databaseFull';
    bytes: number;
} | {
    kind: 'filesFull';
    bytes: number;
} | {
    kind: 'requests';
} | {
    kind: 'storageWarning';
    percent: number;
};
export declare function usageAlert(input: {
    workerLimit: boolean;
    account: AccountUsage | undefined;
    mailbox: Storage | undefined;
    plan: WorkersPlan | undefined;
}): UsageAlert | null;
export interface UsageText {
    level: 'warning' | 'full';
    title: string;
    text: string;
    freeUp: boolean;
}
export declare function resetTime(now: Date): string;
export declare function usageText(alert: UsageAlert, now: Date): UsageText;
export {};
