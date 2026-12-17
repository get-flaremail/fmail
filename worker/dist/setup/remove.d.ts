import type { SetupContext } from './host.ts';
import type { Mailbox, Removal, RemoveChoices } from './model.ts';
export type RemoveStep = 'rules' | 'files' | 'worker' | 'bucket' | 'sending';
export declare class WorkerUnreachableError extends Error {
    constructor();
}
export declare function prepareRemoval(ctx: SetupContext, input: {
    mailbox: Mailbox;
    choices: RemoveChoices;
    force: boolean;
}): Promise<Removal>;
export declare function removeFromCloudflare(ctx: SetupContext, removal: Removal, onStep: (step: RemoveStep) => void): Promise<void>;
