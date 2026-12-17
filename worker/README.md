# FlareMail Worker

The mail Worker of FlareMail. It runs in its user's own Cloudflare account: it receives mail through Email Routing, keeps it in a Durable Object and R2, sends mail, and answers the FlareMail apps through an API under `/v1`.

[![Set up yours](docs/set-up-yours.svg)](https://setup.flaremail.app/)

![FMail, the web app that this Worker serves](docs/inbox.png)

The setup app installs this Worker for you, with FMail, the web app that it serves. **[Try the demo](https://inbox.flaremail.app/demo/)** with made-up mail first.

This folder is also a package, `@flaremail/worker`. The web app in this repo uses it as a workspace, and the phone app installs it from this folder:

| Entry point | What it holds |
| --- | --- |
| `@flaremail/worker/bundle` | The Worker as one module, with its version and compatibility date. The apps upload it to their users' accounts. |
| `@flaremail/worker/contract` | Every request and answer of the API, as zod schemas. |
| `@flaremail/worker/text` | Text helpers that the Worker and the apps share. |
| `@flaremail/worker/search` | The search operators, such as `from:` and `has:attachment`, and the fields of the search options that write them. |
| `@flaremail/worker/corpus` | Test mail, for checks and local development. |
| `@flaremail/worker/seed` | A large mailbox of generated mail, delivered to a local Worker. |

The package ships compiled files in `dist/`, because Node does not run TypeScript inside `node_modules`.

## Commands

Run them in this folder, after `npm install` in the repo's root.

```sh
npm run dev       # the Worker on this computer, with secrets in .dev.vars
npm run replay    # starts the Worker on empty state, sends it the test mail, and checks every answer
npm run seed      # fills a running `npm run dev` with a large mailbox
npm run check     # types, lint, and whether dist/ and the source are the recorded version
npm run build     # writes dist/, and raises the version when the Worker's code changed
```

## Changing the Worker

1. Change the code, and run `npm run replay`.
2. Run `npm run build`. When the Worker's module differs from the one in `version.json`, the build raises `WORKER_VERSION` in `shared/contract.ts` by one, sets the package's major version to it, and records the new module's hash. The apps upgrade a mailbox only when their bundle is newer.
3. Run `npm run check`, which fails when the source or `dist/` is not the recorded version.
4. Commit `dist/`, `version.json`, `package.json` and the contract with the change.

The API only grows: nothing under `/v1` is removed or renamed, because old apps keep talking to new Workers.

## Webhooks

An owner can give the mailbox addresses on the web to post to when mail arrives. The mail app sets them up in Settings, Webhooks.

- **The request** is a `POST` with a JSON body: `{ "type": "message.received", "timestamp": "…", "data": { … } }`. `webhookEventSchema` in the contract describes it. The data holds the message's ids, sender, recipients, subject, snippet, date, own address, and its files' names and sizes, and its text when the webhook includes it. The test button sends `"type": "webhook.test"`.
- **It is signed** as [Standard Webhooks](https://www.standardwebhooks.com) sign requests, so their libraries can verify it. `webhook-signature` holds `v1,` and the base64 HMAC-SHA-256 of `<webhook-id>.<webhook-timestamp>.<body>`, with the bytes after `whsec_` in the secret as the key.
- **The answer** must be a 2xx within 10 seconds. Redirects are not followed.
- **A failed delivery** is tried six more times: after 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours and 15 hours. When the last try fails, the mailbox switches the webhook off and says why. Each try has the same `webhook-id`, so a receiver can skip one that it has seen.

Verifying a request in Node:

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

function verify(secret, headers, body) {
    const id = headers['webhook-id']
    const timestamp = headers['webhook-timestamp']
    const key = Buffer.from(secret.slice('whsec_'.length), 'base64')
    const expected = Buffer.from(createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64'))
    const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300
    return fresh && headers['webhook-signature'].split(' ').some((part) => {
        const given = Buffer.from(part.startsWith('v1,') ? part.slice(3) : '')
        return given.length === expected.length && timingSafeEqual(given, expected)
    })
}
```

## License

MIT
