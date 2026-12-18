import { PERMISSIONS, STEPS } from '../../facts.ts'

const WHY: Record<keyof typeof PERMISSIONS, string> = {
    zoneRead: 'Lists your domains.',
    zoneSettings: 'Turns on Email Routing for the domain.',
    dns: "Reads the domain's mail records, and adds the ones that are missing.",
    routingRules: "Sends all of the domain's mail to the mailbox, with its catch-all rule.",
    routingAddresses: 'Verifies the addresses that you send to, under Recipients.',
    sending: 'Turns on sending for the domain, and reads its sending limits.',
    workers: 'Installs, publishes and upgrades the mail Worker.',
    r2: 'Creates the storage for your mail.',
    analytics: "Shows the account's usage.",
    billing: 'Tells the free plan from Workers Paid.',
}

const isPermission = (id: string): id is keyof typeof PERMISSIONS => id in PERMISSIONS

export const PERMISSION_ROWS = Object.keys(PERMISSIONS)
    .filter(isPermission)
    .map((id) => [{ strong: PERMISSIONS[id].label }, WHY[id]])

const WORK: Record<(typeof STEPS)[number]['id'], string> = {
    credential: 'Lists the accounts that the token reaches.',
    account: "Reads the account's plan, to tell the free plan from Workers Paid.",
    domains: "Checks the domain's mail records once more.",
    bucket: 'Creates an R2 bucket for your mail, named fmail-, your domain, and ten random letters and digits.',
    worker: 'Uploads the mail Worker, with its Durable Object, the bucket and the mail app.',
    url: "Turns on the Worker's address on workers.dev. An account without a workers.dev name gets one that starts with mail-.",
    device: 'Waits until the Worker answers, then connects setup to it, so that setup can make your sign-in links.',
    routing: 'Turns on Email Routing for the domain. Cloudflare adds its mail records.',
    sending: 'Turns on Email Sending for the domain, if you chose to send.',
    rules: "Sets the domain's catch-all rule to the mail Worker. Rules for single addresses stay as they are.",
}

export const STEP_ROWS = STEPS.map((step) => [{ strong: step.title }, WORK[step.id]])
