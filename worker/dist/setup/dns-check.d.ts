import type { DnsRecord, RequiredRecord } from './cloudflare/api.ts';
export type RecordState = 'ok' | 'missing' | 'different';
export interface RecordCheck {
    record: RequiredRecord;
    state: RecordState;
}
export declare function checkRecords(required: readonly RequiredRecord[], actual: readonly DnsRecord[]): RecordCheck[];
