import type { Settings } from '../shared/contract.ts'
import * as api from './cloudflare/api.ts'
import { CloudflareError, CODES, isCloudflareError } from './cloudflare/request.ts'
import { restoredRule, workerNamedBy } from './domains.ts'
import type { SetupContext } from './host.ts'
import type { MailEndpoint } from './mail.ts'
import type { DomainChoice, Mailbox, Removal, RemoveChoices } from './model.ts'
import { connect } from './steps.ts'

export type RemoveStep = 'rules' | 'files' | 'worker' | 'bucket' | 'sending'

export class WorkerUnreachableError extends Error {
    constructor() {
        super('The mail Worker does not answer, so rules that the app replaced cannot be put back.')
        this.name = 'WorkerUnreachableError'
    }
}

async function restoreRules(
    ctx: SetupContext,
    mailbox: Mailbox,
    replaced: Settings['replacedRules']
) {
    for (const zone of await api.listZones(ctx.cf, mailbox.accountId)) {
        let rules: api.RoutingRule[]
        try {
            rules = await api.listRoutingRules(ctx.cf, zone.id)
        } catch (error) {
            if (error instanceof CloudflareError && error.isPermissionError) continue
            throw error
        }
        for (const rule of rules.filter((item) => workerNamedBy(item) === mailbox.workerName)) {
            const [matcher] = rule.matchers
            const address = matcher?.type === 'literal' ? matcher.value?.toLowerCase() : undefined
            if (!(rule.id && address)) continue
            const before = restoredRule(replaced[address])
            if (before) {
                await api.updateRoutingRule(ctx.cf, zone.id, rule.id, {
                    name: rule.name ?? '',
                    matchers: [{ type: 'literal', field: 'to', value: address }],
                    ...before,
                })
            } else {
                await api.deleteRoutingRule(ctx.cf, zone.id, rule.id)
            }
        }
        const catchAll = await api.getCatchAll(ctx.cf, zone.id)
        if (workerNamedBy(catchAll) !== mailbox.workerName) continue
        await api.updateCatchAll(ctx.cf, zone.id, {
            name: catchAll.name ?? '',
            matchers: [{ type: 'all' }],
            // Cloudflare's default: mail to other addresses bounces
            ...(restoredRule(replaced[`*@${zone.name}`]) ?? {
                enabled: false,
                actions: [{ type: 'drop' }],
            }),
        })
    }
}

async function eraseFiles(ctx: SetupContext, endpoint: MailEndpoint) {
    let done = false
    while (!done) done = (await ctx.mail.eraseFiles(endpoint)).done
}

async function deleteRemainingFiles(ctx: SetupContext, mailbox: Mailbox) {
    while (true) {
        let keys: string[]
        try {
            keys = await api.listBucketKeys(ctx.cf, mailbox.accountId, mailbox.bucket)
        } catch (error) {
            if (isCloudflareError(error, CODES.bucketMissing)) return
            throw error
        }
        if (keys.length === 0) return
        for (const key of keys) {
            await api.deleteBucketObject(ctx.cf, mailbox.accountId, mailbox.bucket, key)
        }
    }
}

async function removeSending(ctx: SetupContext, domains: DomainChoice[]) {
    for (const domain of domains) {
        const sending = await api.listSendingDomains(ctx.cf, domain.zoneId)
        for (const item of sending.filter((entry) => entry.name === domain.name)) {
            await api.removeSendingDomain(ctx.cf, domain.zoneId, item.id)
        }
    }
}

export async function prepareRemoval(
    ctx: SetupContext,
    input: { mailbox: Mailbox; choices: RemoveChoices; force: boolean }
): Promise<Removal> {
    const { mailbox, choices } = input
    try {
        const endpoint = await connect(ctx, mailbox)
        return { mailbox, choices, replaced: (await ctx.mail.settings(endpoint)).replacedRules }
    } catch {
        if (!input.force) throw new WorkerUnreachableError()
        return { mailbox, choices, replaced: {} }
    }
}

async function endpointIfThere(ctx: SetupContext, mailbox: Mailbox) {
    try {
        return await connect(ctx, mailbox)
    } catch {
        return null
    }
}

export async function removeFromCloudflare(
    ctx: SetupContext,
    removal: Removal,
    onStep: (step: RemoveStep) => void
) {
    const { mailbox, choices, replaced } = removal
    onStep('rules')
    await restoreRules(ctx, mailbox, replaced)
    if (choices.deleteMail) {
        const endpoint = await endpointIfThere(ctx, mailbox)
        if (endpoint) {
            onStep('files')
            await eraseFiles(ctx, endpoint)
        }
        onStep('worker')
        await api.deleteWorker(ctx.cf, mailbox.accountId, mailbox.workerName)
        onStep('bucket')
        await deleteRemainingFiles(ctx, mailbox)
        await api.deleteBucket(ctx.cf, mailbox.accountId, mailbox.bucket)
    }
    if (choices.removeSending) {
        onStep('sending')
        await removeSending(ctx, mailbox.domains)
    }
}
