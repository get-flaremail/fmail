export const STEPS = [
    { id: 'credential', title: 'Check the API token' },
    { id: 'account', title: 'Choose the account' },
    { id: 'domains', title: 'Choose the domain' },
    { id: 'bucket', title: 'Create storage for mail' },
    { id: 'worker', title: 'Install the mail Worker' },
    { id: 'url', title: 'Publish the Worker on workers.dev' },
    { id: 'device', title: 'Connect this device' },
    { id: 'routing', title: 'Turn on Email Routing' },
    { id: 'sending', title: 'Turn on sending' },
    { id: 'rules', title: 'Deliver all mail to the mailbox' },
];
export const INITIAL_SETUP = {
    accountId: null,
    domains: [],
    workerName: null,
    stage: { kind: 'installing' },
    sending: null,
    catchAll: null,
    rulesChangedAt: 0,
};
export class SetupStop extends Error {
    reason;
    constructor(reason) {
        super(`Setup stopped: ${reason.kind === 'problem' ? reason.problem.kind : reason.wait.kind}`);
        this.name = 'SetupStop';
        this.reason = reason;
    }
}
export const needsUser = (problem) => new SetupStop({ kind: 'problem', problem });
export const retryLater = (wait, retryInMs) => new SetupStop({ kind: 'wait', wait, retryInMs });
