# FMail

Mail on your own domain, in your own Cloudflare account. FMail is a mail app in the style of Gmail that runs on Cloudflare's free plan. Your mail stays in your account, and no one else's server reads it.

[![Set up yours](.github/assets/set-up-yours.svg)](https://setup.flaremail.app/)

![Like Gmail, but under your control: the inbox in a browser and on an iPhone](.github/assets/hero.png)

**[Try the demo](https://inbox.flaremail.app/demo/)** with made-up mail. It runs in your browser, and nothing you do leaves the tab.

![A short film of the demo: a photo, a star, a search and a new message](.github/assets/film.gif)

The film is also in [full size](.github/assets/film.mp4).

## What it does

- Conversations, stars, an archive, labels, and search that finds words in every message. Search options and operators work as in Gmail, such as `from:`, `has:attachment` and `after:`.
- Rich text, drafts that save as you write, files, and replies that open in place.
- Every address at your domain. You add the ones you use, each with its own signature, and mail for any other address waits under Other addresses, or bounces if you choose.
- People: give someone the mail of one address, and keep the others to yourself.
- Webhooks, signed, for the mail that arrives.
- Keyboard shortcuts as in Gmail. Press `?` to see them.
- Light and dark themes, and a layout for phones.

![Search with Gmail's operators, every address at your domain, undo send and keyboard shortcuts](.github/assets/features.png)

## How it works

FMail has three parts.

| Part | Where it runs | What it does |
| --- | --- | --- |
| **Your mailbox** | Your Cloudflare account | One Worker receives mail through Email Routing, keeps it in a Durable Object and in R2, and sends mail. It also serves the mail app, at its workers.dev address. |
| **The setup app** | [setup.flaremail.app](https://setup.flaremail.app/), or your own copy | Installs, upgrades and removes your mailbox, with a Cloudflare API token. It also shows your domain's state, the account's usage and, on the free plan, its verified recipients. |
| **The phone app** | Your phone | Mail, with setup built in. |

![How mail moves: from anyone to Email Routing and your Worker, in your Cloudflare account, and then to you](.github/assets/your-account.png)

Setup keeps your API token in this browser, in a cookie that page scripts cannot read, until you choose "Forget the token". The setup app's server passes each request on to Cloudflare, and stores nothing. The mail app never sees the token.

![Setup's steps, from checking the API token to delivering all mail to the mailbox](.github/assets/setup.png)

### Good to know

- **The free plan is enough.** It allows 100,000 Worker requests a day. The mail app shows a banner when storage runs low, or when the day's requests are used up.
- **Sending on the free plan.** There, Cloudflare delivers only to addresses that you verified. The mail app tells you when a recipient needs it, and links to the right screen in setup.

![The mail app on an iPhone, a tablet and an Android phone](.github/assets/every-screen.png)

## Run your own setup app

The setup app is the same code that runs at setup.flaremail.app.

```sh
npm install
npm run setup      # on this computer, at http://localhost:5173
```

To put it in your own Cloudflare account:

```sh
npx cf auth login
FMAIL_DOMAIN=setup.example.com npm run deploy
```

Two settings come from the environment, so that no file needs an edit:

- `FMAIL_DOMAIN`: the address of your copy. The mail app that your copy installs links back to it. Without it, the copy is on workers.dev only, and the mail app links to setup.flaremail.app.
- `PUSH_URL`: the notification service that your mailboxes use for phones. It is FlareMail's own unless you set it. An empty value turns notifications off.

## Development

The mail Worker is in `worker/`, a workspace of this repo, which the apps use as the package `@flaremail/worker`. Its own commands run from there, or from here with `--workspace worker`. After a change to the Worker, `npm run build --workspace worker` writes the package that the apps use.

```sh
npm run dev            # the mail app, with a local Worker and a mailbox full of test mail
npm run dev:offline    # the setup app, with a stand-in for Cloudflare's API
npm run demo           # builds the demo and serves it at http://localhost:8791
npm run check          # types and lint
npm run build          # the mail app, its release, and the setup app
```

The checks drive the apps in a browser. Each one names the stack that it needs at its top:

```sh
node scripts/checks/inbox.mts
```

`node scripts/dev.mts --built` and `node scripts/dev-offline.mts --built` serve the built apps with their security headers, as Cloudflare does.

## License

MIT
