import {
    bodySchema,
    contactSchema,
    deviceSchema,
    draftSchema,
    labelSchema,
    mailboxSettingsSchema,
    meSchema,
    settingsSchema,
    statusSchema,
    threadDetailSchema,
    userSchema,
    webhookSchema,
} from '@flaremail/worker/contract'
import * as z from 'zod/mini'

export const SNAPSHOT_PATH = '/demo/snapshot.json'
export const RAW_PATH = '/demo/raw'

export const demoSnapshotSchema = z.object({
    takenAt: z.number(),
    me: meSchema,
    status: statusSchema,
    threads: z.array(threadDetailSchema),
    bodies: z.record(z.string(), bodySchema),
    drafts: z.array(draftSchema),
    labels: z.array(labelSchema),
    contacts: z.array(contactSchema),
    settings: settingsSchema,
    mailbox: mailboxSettingsSchema,
    devices: z.array(deviceSchema),
    people: z.array(userSchema),
    webhooks: z.array(webhookSchema),
    refused: z.array(z.string()),
})

export type DemoSnapshot = z.infer<typeof demoSnapshotSchema>
