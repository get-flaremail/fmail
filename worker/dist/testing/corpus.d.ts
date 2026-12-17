import { Buffer } from 'node:buffer';
export declare const ME = "me@example.test";
export interface CorpusMessage {
    name: string;
    from: string;
    raw: Buffer;
}
export declare function buildCorpus(): CorpusMessage[];
