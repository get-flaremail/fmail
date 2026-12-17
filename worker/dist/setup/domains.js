import * as api from "./cloudflare/api.js";
import { CODES, isCloudflareError } from "./cloudflare/request.js";
import { checkRecords } from "./dns-check.js";
import { RULE_NAME } from "./names.js";
export class ExistingRuleError extends Error {
    subject;
    target;
    constructor(subject, target) {
        super(`Mail to ${subject} already goes somewhere else.`);
        this.name = 'ExistingRuleError';
        this.subject = subject;
        this.target = target;
    }
}
export class OtherProviderError extends Error {
    zone;
    provider;
    constructor(zone, provider) {
        super(`Mail for ${zone.name} goes to ${provider}. Remove its MX records in the dashboard to use the domain here.`);
        this.name = 'OtherProviderError';
        this.zone = zone;
        this.provider = provider;
    }
}
export function workerNamedBy(rule) {
    const [action] = rule.actions;
    return action?.type === 'worker' ? (action.value?.[0] ?? '') : null;
}
export function targetOf(rule, workerName) {
    if (!rule.enabled)
        return { kind: 'off' };
    const name = workerNamedBy(rule);
    if (name !== null)
        return name === workerName ? { kind: 'app' } : { kind: 'worker', name };
    const [action] = rule.actions;
    if (action?.type === 'forward')
        return { kind: 'forward', to: action.value ?? [] };
    return { kind: 'drop' };
}
export function busyOf(rule, workerName) {
    const target = targetOf(rule, workerName);
    return target.kind === 'forward' || target.kind === 'worker' ? target : null;
}
export const seenOf = (rule) => JSON.stringify({ enabled: rule.enabled, actions: rule.actions });
const PROVIDERS = [
    [/(?:^|\.)(?:google|googlemail)\.com$/u, 'Google Workspace'],
    [/(?:^|\.)outlook\.com$/u, 'Microsoft 365'],
    [/(?:^|\.)zoho\.[a-z.]+$/u, 'Zoho Mail'],
    [/(?:^|\.)(?:messagingengine|fastmail)\.com$/u, 'Fastmail'],
    [/(?:^|\.)protonmail\.ch$/u, 'Proton Mail'],
    [/(?:^|\.)icloud\.com$/u, 'iCloud Mail'],
];
const FINAL_DOT = /\.$/u;
export async function providerOf(ctx, zone) {
    const records = await api.listDnsRecords(ctx.cf, zone.id, { type: 'MX', name: zone.name });
    const other = records.find((record) => !record.content.endsWith('.mx.cloudflare.net'));
    if (!other)
        return null;
    const host = other.content.toLowerCase().replace(FINAL_DOT, '');
    return PROVIDERS.find(([pattern]) => pattern.test(host))?.[1] ?? host;
}
// Cloudflare adds and locks the MX, SPF and DKIM records that receiving needs
export async function turnOnReceiving(ctx, zone) {
    try {
        await api.enableEmailRouting(ctx.cf, zone.id, zone.name);
    }
    catch (error) {
        if (!isCloudflareError(error, CODES.otherMailProvider))
            throw error;
        throw new OtherProviderError(zone, (await providerOf(ctx, zone)) ?? 'another provider');
    }
}
// Cloudflare adds a DMARC record with p=reject when the domain has none
export async function turnOnSending(ctx, zone) {
    const provider = await providerOf(ctx, zone);
    if (provider)
        throw new OtherProviderError(zone, provider);
    await api.onboardSendingDomain(ctx.cf, zone.id, zone.name);
}
export async function keepReplacedRule(ctx, endpoint, { key, rule, copyTo }) {
    const settings = await ctx.mail.settings(endpoint);
    await ctx.mail.saveSettings(endpoint, {
        ...settings,
        replacedRules: {
            [key]: { enabled: rule.enabled, actions: rule.actions },
            ...settings.replacedRules,
        },
        forwardCopies: copyTo
            ? { ...settings.forwardCopies, [key]: copyTo }
            : settings.forwardCopies,
    });
}
const ACTION_TYPES = new Set(['worker', 'forward', 'drop']);
export function restoredRule(rule) {
    if (!rule)
        return null;
    const actions = rule.actions.filter((action) => ACTION_TYPES.has(action.type));
    return { enabled: rule.enabled, actions };
}
export async function takeCatchAll(ctx, endpoint, input) {
    const { zone, rule, workerName, copyTo } = input;
    await keepReplacedRule(ctx, endpoint, { key: `*@${zone.name}`, rule, copyTo });
    await api.updateCatchAll(ctx.cf, zone.id, {
        name: RULE_NAME,
        enabled: true,
        matchers: [{ type: 'all' }],
        actions: [{ type: 'worker', value: [workerName] }],
    });
    ctx.host.choices.update({ rulesChangedAt: Date.now() });
}
const addressOf = (rule) => {
    const [matcher] = rule.matchers;
    if (rule.matchers.length !== 1 || matcher?.type !== 'literal' || matcher.field !== 'to')
        return null;
    return matcher.value?.toLowerCase() ?? null;
};
export async function loadRecords(ctx, domain) {
    const zoneId = domain.zone.id;
    const [receiving, sending, mx, txt] = await Promise.all([
        api.getRoutingDns(ctx.cf, zoneId),
        domain.sending ? api.getSendingDns(ctx.cf, zoneId, domain.sending.id) : Promise.resolve([]),
        api.listDnsRecordsOfType(ctx.cf, zoneId, 'MX'),
        api.listDnsRecordsOfType(ctx.cf, zoneId, 'TXT'),
    ]);
    const actual = [...mx, ...txt];
    return { receiving: checkRecords(receiving, actual), sending: checkRecords(sending, actual) };
}
export async function loadDomain(ctx, mailbox, endpoint, zone) {
    const { zoneId } = zone;
    const [routing, rules, catchAll, sendingDomains, settings] = await Promise.all([
        api.getEmailRouting(ctx.cf, zoneId),
        api.listRoutingRules(ctx.cf, zoneId),
        api.getCatchAll(ctx.cf, zoneId),
        api.listSendingDomains(ctx.cf, zoneId),
        ctx.mail.settings(endpoint),
    ]);
    const sending = sendingDomains.find((domain) => domain.name === zone.name) ?? null;
    const addresses = rules.flatMap((rule) => {
        const address = addressOf(rule);
        return address && rule.id
            ? [{ id: rule.id, address, target: targetOf(rule, mailbox.workerName), rule }]
            : [];
    });
    return {
        zone: { id: zoneId, name: zone.name },
        receiving: routing.enabled && routing.status === 'ready',
        addresses: addresses.sort((a, b) => a.address.localeCompare(b.address)),
        catchAll: { target: targetOf(catchAll, mailbox.workerName), rule: catchAll },
        sending: sending ? { id: sending.id, enabled: sending.enabled } : null,
        replaced: settings.replacedRules,
        copies: settings.forwardCopies,
    };
}
export async function deliverAllMail(ctx, mailbox, endpoint, input) {
    const { domain, takeover } = input;
    const busy = busyOf(domain.catchAll.rule, mailbox.workerName);
    if (busy && !takeover) {
        throw new ExistingRuleError(`other addresses at ${domain.zone.name}`, busy);
    }
    await takeCatchAll(ctx, endpoint, {
        zone: domain.zone,
        rule: domain.catchAll.rule,
        workerName: mailbox.workerName,
        copyTo: takeover?.kind === 'appAndForward' ? takeover.to : null,
    });
}
export async function fixSending(ctx, domain, records) {
    if (!domain.sending)
        await turnOnSending(ctx, domain.zone);
    for (const check of records.filter((item) => item.state === 'missing')) {
        await api.createDnsRecord(ctx.cf, domain.zone.id, check.record);
    }
}
// Cloudflare needs about this long before a new or changed rule works
export const RULE_SETTLE_MS = 60_000;
// Cloudflare mails a new destination at once. At one of the user's own domains, that mail takes the
// old route until a recent rule change works, so it waits for the change (ms).
export function settleDelay(input) {
    const domain = input.email.slice(input.email.lastIndexOf('@') + 1).toLowerCase();
    const own = [...input.choices.domains.map((item) => item.name), ...input.ownDomains];
    if (!own.includes(domain))
        return 0;
    return Math.max(0, input.choices.rulesChangedAt + RULE_SETTLE_MS - input.now);
}
// Cloudflare emails the address a link. It counts as verified once the link is opened.
export async function addDestination(ctx, input) {
    const address = input.email.trim().toLowerCase();
    const delay = settleDelay({
        choices: ctx.host.choices.get(),
        ownDomains: input.ownDomains,
        email: address,
        now: Date.now(),
    });
    if (delay > 0)
        await new Promise((resolve) => setTimeout(resolve, delay));
    await api.createDestination(ctx.cf, input.accountId, address);
}
export async function removeDestination(ctx, accountId, id) {
    try {
        await api.deleteDestination(ctx.cf, accountId, id);
    }
    catch (error) {
        if (!isCloudflareError(error, CODES.destinationTooNew))
            throw error;
        throw new Error('Cloudflare does not allow removing an address this soon after it was added. Try again in about 10 minutes.');
    }
}
