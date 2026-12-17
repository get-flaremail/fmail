import { Buffer } from 'node:buffer';
export declare const SECOND_ADDRESS = "hello@example.test";
export interface Delivery {
    from: string;
    to: string;
    raw: Buffer;
}
export declare function generatedMail(count: number): Delivery[];
export declare function seedMailbox(input: {
    base: string;
    token: string;
    count: number;
    onProgress?: (done: number, total: number) => void;
}): Promise<{
    delivered: number;
}>;
