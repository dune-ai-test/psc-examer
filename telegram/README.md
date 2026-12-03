# Padanam Telegram scanner

A private Telegram bot that turns forwarded question-paper photos into Padanam
content. The administrator forwards one or more photos, chooses **Question set**
or **Deck cards**, and the extracted content is written to the normal Padanam
databases. Nothing is imported until the bot has read the photos and saved the
result.

This folder contains all Telegram-specific code. The only file outside it is the
thin Pages Function at `functions/api/telegram.js`.

## Why there is no separate Worker

The bot runs as a Cloudflare Pages Function at `/api/telegram`. Pages Functions
have a short background budget, so the webhook does only fast work:

1. Store the Telegram update in Neon and return `200` immediately.
2. Schedule a short internal `?task=prompt` or `?task=run` request.
3. Each task does one bounded step, saves its state in Neon, and schedules the
   next task.
4. A processing lease and a recovery task pick up a dropped link. Telegram
   retries are deduplicated by `update_id`.

No Worker, Queue or Cron is required. The durable state lives in the main Neon
database in three tables that are created automatically:

- `padanam_telegram_updates` — webhook dedupe and retry state.
- `padanam_telegram_batches` — the open photo batch, chosen mode, progress,
  lease and saved import metadata.
- `padanam_telegram_photos` — the Telegram file IDs for the current batch.
  These rows are deleted after a successful import, undo or cancel. They are
  kept only while a failed batch can be retried.
- `padanam_telegram_events` — timestamped diagnostics for each batch: webhook
  photo, mode choice, Telegram download, AI request, save and error stages.
  Events are kept for seven days and are visible in Telegram with `/logs`.

Telegram photos themselves are downloaded only for extraction. Padanam stores
the extracted text, not the images.

## Setup

### 1. Deploy the normal Padanam site first

The bot needs the existing account and database secrets:

| Name | Why |
| --- | --- |
| `AUTH_SECRET` | resolves the admin workspace |
| `ADMIN_USERNAME` | the admin library owner |
| `ADMIN_PASSWORD` | existing account bootstrap |
| `NEON_CONNECTION_STRING` | bot state, sets, and deck progress |

Deck mode also needs the optional scanned-deck database:

| Name | Why |
| --- | --- |
| `DECK_NEON_CONNECTION_STRING` | stores imported deck cards |
| `DECK_NEON_HTTP_ENDPOINT` | optional custom Neon SQL endpoint |

Configure the AI provider in **Admin console → AI scanning**, or set the
existing `SCAN_PROVIDER`, `GEMINI_*` or `OPENAI_*` variables. The bot uses the
same provider settings as the scanner. Question-set mode does not need the deck
database.

### 2. Add the Telegram secrets

Add these in **Cloudflare Pages → Settings → Variables and Secrets** and
redeploy:

| Name | Required | Value |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | yes | token from [@BotFather](https://t.me/BotFather) |
| `TELEGRAM_WEBHOOK_SECRET` | yes | random `A-Z`, `a-z`, `0-9`, `_`, `-`; at least 16 characters |
| `TELEGRAM_ADMIN_IDS` | yes | numeric Telegram IDs, separated by spaces or commas |
| `TELEGRAM_MAX_IMAGES` | no | photos per batch, 1–8; default 8 |
| `TELEGRAM_AI_TIMEOUT_MS` | no | AI timeout per photo, 10000–27000 ms; default 25000 |
| `PADANAM_WEB_URL` | no | public app origin used for buttons, for example `https://padanam.example.com` |

`TELEGRAM_ADMIN_IDS` is an allow-list. A non-admin who messages the bot gets a
reply containing their numeric ID; add that ID to the list and redeploy. Keep
the bot in private chats only. Groups and channels are rejected.

Generate a webhook secret with any password manager or:

```
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

### 3. Register the webhook

The webhook URL is your deployed Pages origin plus `/api/telegram`. The script
uses only Node's built-in `fetch` (Node 18 or newer):

```
node telegram/set-webhook.mjs ^
  --url https://padanam.example.com ^
  --token 123456:ABC... ^
  --secret your-webhook-secret
```

You can also use environment variables:

```
$env:TELEGRAM_BOT_TOKEN = "123456:ABC..."
$env:TELEGRAM_WEBHOOK_SECRET = "your-webhook-secret"
$env:PADANAM_WEB_URL = "https://padanam.example.com"
node telegram/set-webhook.mjs
```

Useful flags:

```
node telegram/set-webhook.mjs --info
node telegram/set-webhook.mjs --delete
node telegram/set-webhook.mjs --delete --drop-pending
```

`--url`, `--token` and `--secret` override the environment variables. The script
never prints the token or the secret.

Open `https://padanam.example.com/api/telegram` in a browser to see a safe
configuration summary. It returns `200` when the bot and its Neon database are
configured, otherwise `503` with a message naming the missing setting. It never
returns the token, secret or admin IDs.

### 4. Check it

1. Open a private chat with the bot and send `/start`.
2. Send `/id`; the reply shows the chat and user IDs.
3. Forward one question-paper photo.
4. Choose **Question set** or **Deck cards**.
5. Review the saved message. Question sets open in the admin library; deck cards
   open in the deck library.

New question sets stay in the admin library until you assign them to learners in
**Admin console → Accounts**. Deck imports go to the shared scanned-deck pool and
are visible to signed-in users.

## Commands

| Command | What it does |
| --- | --- |
| `/start` | show the short introduction |
| `/help` | show commands and behaviour |
| `/cancel` | discard the current collecting, waiting or processing batch |
| `/status` | show the current batch and progress |
| `/logs` | show recent diagnostics for the last batch; `/logs b_<id>` for a specific batch |
| `/id` | show the chat and Telegram user ID |
| `/retry` | retry the last failed batch using its saved file IDs |
| `/undo` | remove the last saved import |

Every inline button repeats the same checks. `Undo` appears on the saved message
and also works after the status message is replaced.

## Batch behaviour

- Photos are collected into one batch for 3.5 seconds after the last photo.
  This groups Telegram albums and separate forwards.
- A batch waits at most 10 minutes for a mode choice. After that the buttons
  report that the batch expired.
- Up to 8 photos are read per batch by default. Additional photos are ignored.
- The largest Telegram `message.photo` size up to 1600 px on its longest side is
  used, matching the web scanner. If the next size down would be smaller than
  1280 px, the next larger size is used instead so text stays readable. JPEG,
  PNG and WebP documents are also accepted. Telegram bots can download files up
  to 20 MB, but the scanner accepts at most 6 MB of base64 image data (about
  4.5 MB of JPEG/PNG bytes), so very large photos are rejected with a clear
  message.
- Each photo is sent to the AI provider in its own request with a 25-second
  timeout (`TELEGRAM_AI_TIMEOUT_MS`, up to 27 seconds). The page results are
  merged and duplicate questions/cards are removed before saving. Use a fast
  vision model such as `gemini-2.5-flash`; reasoning models often need more than
  25 seconds for a dense page.
- Question-set mode writes a normal set payload to `padanam_sets` under the
  `admin:<username>` workspace with `source: "scan"`. Question IDs are `q_1`,
  `q_2`, … and each question keeps the four-option English/Malayalam shape used
  by the rest of the app.
- Deck mode writes to `padanam_deck_cards` with a deterministic
  `scan_tg_<batch>` deck ID. The cards use the same `deckTitle`, `stemMl`,
  `answerMl` and `source` payload fields as **Save to decks** in the scanner.
- A saved question set is **not** assigned to learners automatically.
- `Undo` deletes the imported set (including copies already assigned to
  learners) and writes tombstones so offline clients cannot resurrect it.
  Deck undo deletes the batch's cards and the matching
  `scan:<deckId>:<cardId>` progress rows.

## Failure handling

- The webhook secret is checked against `X-Telegram-Bot-Api-Secret-Token`.
  Requests without it get `401`.
- `update_id` is the primary key in `padanam_telegram_updates`; Telegram retries
  cannot create a second batch for the same update.
- The same `file_unique_id` cannot be added twice to one batch.
- The internal task endpoint requires an HMAC-like token derived from the bot
  token and webhook secret. It is not a public recovery endpoint.
- A lost task is recovered when the lease expires. Any later Telegram update
  schedules a recovery pass; `/status` is a convenient way to nudge it.
- A batch that fails repeatedly (five dropped task attempts) is marked failed
  rather than retrying forever. The saved photos remain available for `/retry`.
- If the AI provider returns invalid JSON, marks no usable questions or times
  out, the failure message includes the reason and a **Retry** button.
- `/logs` shows the last stages for the batch, including whether the failure was
  during Telegram file download, the AI request or the Padanam save. The same
  structured events are written to the Pages Function logs.
- If the import is saved but the Telegram confirmation cannot be sent, the batch
  is still marked done. Use `/status` or `/undo` later.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `/api/telegram` returns `503` | Add the missing secret named in the response; redeploy |
| Telegram says the webhook returned `401` | `TELEGRAM_WEBHOOK_SECRET` does not match the `secret_token` used by `set-webhook.mjs` |
| Bot does not answer at all | Run `node telegram/set-webhook.mjs --info`; check `last_error_message` and the Pages Function logs |
| Photos arrive but no mode buttons appear | Check the Pages logs for `prompt`; send `/status`, then try again |
| “Could not start the extraction task” | The function's self-request to `/api/telegram?task=...` failed. Check that the deployment URL is reachable and that Cloudflare Access is not blocking internal requests |
| “The scanning provider is not configured” | Save the AI provider in **Admin console → AI scanning**, or set the `SCAN_PROVIDER` variables |
| Deck mode says the deck database is missing | Set `DECK_NEON_CONNECTION_STRING` (and redeploy) |
| “The AI model … did not finish within 25s” | Switch to a faster vision model in **Admin console → AI scanning** (Gemini 2.5 Flash is recommended), send a tighter crop, or raise `TELEGRAM_AI_TIMEOUT_MS` up to 27000. Reasoning models are usually too slow for the bot |
| “No multiple-choice questions were found” | Send a sharper photo, crop to the questions, or use deck mode for Q&A pages |
| `/retry` says the photos are gone | Failed photos are cleaned up after 24 hours; send them again |
| A mode button says the batch expired | The 10-minute collection window passed; send the photos again |

If the site is protected by Cloudflare Access, allow the deployment to call its
own `/api/telegram` path, or the internal task requests will receive the Access
login page instead of reaching the Function. The bot cannot use an Access cookie.

## Local development

Set the bot variables in the repository-root `.dev.vars` file and run:

```
npx wrangler pages dev web
```

Telegram requires a public HTTPS webhook, so local testing usually needs a
tunnel such as `cloudflared` or `ngrok`. Point `set-webhook.mjs` at the tunnel
URL. The internal task flow uses the request URL, so it works through the same
tunnel.

## Files

```
telegram/config.js       environment checks and admin allow-list
telegram/api.js          Telegram Bot API and file download client
telegram/db.js           Neon state, leases, cleanup and dedupe
telegram/extract.js      page prompts, AI calls and normalization
telegram/import.js       set/deck writes, undo and tombstones
telegram/ui.js           message text, buttons and status edits
telegram/dispatch.js     authenticated internal task requests
telegram/flow.js         update and callback handling
telegram/tasks.js        prompt, per-photo extraction and recovery tasks
telegram/webhook.js      Pages Function entry point
telegram/set-webhook.mjs webhook registration helper
functions/api/telegram.js thin Pages Function route
```
