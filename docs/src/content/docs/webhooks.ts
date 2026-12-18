import type { WebhookEvent } from '@flaremail/worker/contract'

type Message = Extract<WebhookEvent, { type: 'message.received' }>['data']

const FIELDS: Record<keyof Message, string> = {
    messageId: 'The message, as a number in a string',
    threadId: 'Its conversation, as a number in a string',
    ownAddress: 'Your address that it came to, in small letters',
    from: 'The sender: name and address',
    to: 'The recipients: a list of names and addresses',
    cc: 'The copies: a list of names and addresses',
    subject: 'The subject',
    snippet: 'The start of the text, up to 200 characters',
    date: 'When it arrived, in milliseconds since 1970',
    attachments: 'Its files: name, type, size in bytes, and whether it is inside the text',
    text: 'With the text option only: the text, up to 100,000 characters',
    textTruncated: 'With the text option only: true when the text was cut short',
}

export const FIELD_ROWS = Object.entries(FIELDS).map(([field, text]) => [{ code: field }, text])

export const EXAMPLE = `{
  "type": "message.received",
  "timestamp": "2026-12-17T09:27:14.512Z",
  "data": {
    "messageId": "482",
    "threadId": "131",
    "ownAddress": "alex@rivera.example",
    "from": { "name": "Maya Rivera", "address": "maya@riverafamily.example" },
    "to": [{ "name": "", "address": "alex@rivera.example" }],
    "cc": [],
    "subject": "Photos from Lisbon",
    "snippet": "Finally sorted through the photos! These are my two favourites.",
    "date": 1797499630120,
    "attachments": [
      {
        "filename": "lisbon-sunset.jpg",
        "mimeType": "image/jpeg",
        "size": 37734,
        "inline": false
      }
    ]
  }
}`

export const WORKER = `import { verifyWebhook } from './verify-webhook'

export default {
    async fetch(request, env) {
        const event = await verifyWebhook(request, env.FMAIL_WEBHOOK_SECRET)
        if (event.type === 'message.received') console.log(event.data.subject)
        return new Response(null, { status: 204 })
    },
} satisfies ExportedHandler<{ FMAIL_WEBHOOK_SECRET: string }>`

export const RETRIES = [
    '1 minute',
    '5 minutes',
    '30 minutes',
    '2 hours',
    '6 hours',
    '15 hours',
] as const
