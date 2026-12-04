# Padanam Telegram scanner

A private Telegram bot that turns forwarded question-paper photos into Padanam
content. The administrator forwards one or more photos, chooses **Question set**
or **Deck cards**, and the extracted content is written to the normal Padanam
databases. Nothing is imported until the bot has read the photos and saved the
result.

This folder contains the bot itself. The thin Pages Function at
`functions/api/telegram.js` exposes the webhook, and
`functions/api/telegram-monitor.js` provides the admin monitor API. Both import
the modules in this folder.

## Architecture

The webhook is a Cloudflare Pages Function at `/api/telegram`. It stores the
Telegram update in Neon and returns `200` immediately. Slow work runs in one of
two modes:

- **Pages task chain (default).** Each `?task=` request does one bounded step,
  saves its state in Neon, and schedules the next one. The AI call is limited to
  25 seconds so the task fits inside the Pages `waitUntil` budget.
- **Queue consumer Worker (optional, for 1–2 minute AI calls).** When the Pages
  project has a queue producer binding named `TELEGRAM_TASKS`, every task is
  enqueued instead. The `telegram/worker.js` consumer runs the same task code
  with a 120-second AI timeout (configurable up to 180 seconds) and the queue's
  15-minute wall-clock budget.

Without the queue binding the bot keeps working exactly as before. With it, the
webhook stays on Pages and only the slow extraction moves to the Worker. The
queue is optional and fits the Workers Free plan (10,000 operations per day
included).

The durable state lives in the main Neon database in tables that are created
automatically:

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
| `TELEGRAM_AI_TIMEOUT_MS` | no | AI timeout per photo. Pages default 25000, maximum 27000; the Worker defaults to 120000, maximum 180000 |
| `TELEGRAM_TASK_RUNTIME` | no | set to `worker` only in `telegram/wrangler.toml`; do not set it on Pages |
| `PADANAM_WEB_URL` | no | public app origin used for buttons, for example `https://padanam.example.com` |

`TELEGRAM_ADMIN_IDS` is an allow-list. A non-admin who messages the bot gets a
reply containing their numeric ID; add that ID to the list and redeploy. Keep
the bot in private chats only. Groups and channels are rejected.

These values belong to the Pages project. The optional queue Worker does not
inherit them: Pages and Workers do not share variables or secrets. Add the same
values to the Worker separately when you enable it in step 4.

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
returns the token, secret or admin IDs. `"queue": true` means the Pages project
is using the queue consumer Worker; `false` means the 25-second Pages chain.

### 4. Optional: allow 1–2 minute AI calls with a queue consumer

Pages Functions can produce to a queue but cannot consume one, so this step adds
a small consumer Worker. The Telegram webhook URL does not change, and the bot
keeps working without this step.

Pages and Workers do not share variables or secrets. Every value the Worker
needs must be added to the Worker separately, even when it is already set on the
Pages project.

1. Create the queue in **Workers & Pages → Queues → Create queue** with the name
   `padanam-telegram-tasks` and the default settings. With Wrangler:

   ```
   npx wrangler queues create padanam-telegram-tasks
   ```

2. Deploy the consumer Worker. Do not use the dashboard's Quick Edit: the Worker
   imports files from `telegram/` and `functions/`, so it must be built from the
   repository.

   **Dashboard (Workers Builds):**

   - **Workers & Pages → Create → Worker → Connect to Git**
   - Repository `dune-ai-test/psc-examer`, branch `telegram-bot`
   - Worker name: `padanam-telegram-tasks`
   - **Root directory:** `telegram`
   - Build command: leave empty
   - Deploy command: `npx wrangler deploy`

   `telegram/wrangler.toml` creates the queue consumer and producer bindings and
   sets `TELEGRAM_AI_TIMEOUT_MS=120000` and `TELEGRAM_TASK_RUNTIME=worker`.

   **Wrangler CLI:** from `telegram/`, run:

   ```
   npx wrangler deploy
   ```

   On Windows PowerShell, use `npx.cmd` if `npx` is blocked by the execution
   policy.

3. Add the Worker secrets in **Worker → Settings → Variables and Secrets**
   (type **Secret**):

   ```
   TELEGRAM_BOT_TOKEN
   TELEGRAM_WEBHOOK_SECRET
   TELEGRAM_ADMIN_IDS
   NEON_CONNECTION_STRING
   AUTH_SECRET                   # question-set mode
   ADMIN_USERNAME                # question-set mode
   ADMIN_PASSWORD                # question-set mode
   DECK_NEON_CONNECTION_STRING   # deck mode
   PADANAM_WEB_URL               # recommended; enables the "Open" buttons
   ```

   Add `GEMINI_API_KEY` or `OPENAI_API_KEY` only if the key is stored in
   Cloudflare variables instead of **Admin console → AI scanning**. Add
   `NEON_HTTP_ENDPOINT`, `DECK_NEON_HTTP_ENDPOINT` or `TELEGRAM_MAX_IMAGES` only
   when the Pages project uses them.

   Do not add `TELEGRAM_TASK_RUNTIME` or `TELEGRAM_AI_TIMEOUT_MS` in the
   dashboard, and do not create a separate `TELEGRAM_TASKS` binding in the
   Worker UI; `telegram/wrangler.toml` already configures them. Prefer
   **Secret** over a plain variable because secrets survive future deployments,
   while plain variables may be overwritten by `wrangler.toml`.

   Add these secrets before completing step 4. A Worker without secrets logs
   "not configured" and acknowledges queue messages, so those tasks are dropped
   until the lease expires and a recovery pass retries them.

4. In **Cloudflare Pages → your project → Settings → Bindings**, add a **Queue**
   producer:

   - Variable name: `TELEGRAM_TASKS`
   - Queue: `padanam-telegram-tasks`

   Create a **new Pages deployment** (Deployments → Retry deployment, or push a
   commit). Existing deployments do not receive new bindings. New tasks are then
   enqueued instead of using the 25-second Pages chain.

5. Verify. `/api/telegram` reports `"queue": true` once the Pages binding is
   live. After a photo, `/logs` shows `timeoutMs=120000` in the `ai.start` event.
   Worker logs are under **Workers & Pages → padanam-telegram-tasks → Logs**. The
   queue consumer has a 15-minute wall-clock limit, so a 1–2 minute AI call is
   safe. Raise the timeout in `telegram/wrangler.toml` to at most `180000` and
   redeploy the Worker if the model needs more time.

### 5. Check it

1. Open a private chat with the bot and send `/start`.
2. Send `/id`; the reply shows the chat and user IDs.
3. Forward one question-paper photo.
4. Choose **Question set** or **Deck cards**.
5. Review the saved message. Question sets open in the admin library; deck cards
   open in the deck library.
6. Open `#/bot` on the deployed site while signed in as the administrator to see
   the same batches, extracted items, events and errors in the web monitor.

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
- Each photo is sent to the AI provider in its own request. The Pages fallback
  uses a 25-second timeout (`TELEGRAM_AI_TIMEOUT_MS`, up to 27 seconds). The
  queue Worker defaults to 120 seconds and accepts up to 180 seconds, which is
  enough for slower reasoning models. The page results are merged and duplicate
  questions/cards are removed before saving. `gemini-2.5-flash` is still the
  fastest option for dense pages.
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

## Admin monitor

The administrator can watch the bot from Padanam instead of opening Telegram.
`#/bot` lists every batch with status, mode, photo and item counts, last error,
filters (status, mode, time window, batch ID or caption) and pagination. It also
shows total/in-flight/saved/failed counts, grouped errors from the last 30 days,
the recent event feed, failed batches that still have retryable photos, and the
safe bot configuration state (credentials, task runtime, deck database, photo
limit). `#/bot/b_<id>` shows one batch: extracted questions or cards, photo
metadata, the event timeline, the saved result ID and safe actions.

The page calls `api/telegram-monitor`, which is admin-only and uses the normal
signed session plus the same-origin check. It reads the existing Neon tables and
reuses the bot helpers for actions:

| Action | What it does |
| --- | --- |
| `overview` | totals, status/mode counts, 24-hour activity, grouped errors, recent events, failed batches and config state |
| `batches` | filtered, paginated batch summaries |
| `batch` | one batch with up to 200 extracted items, photo metadata and up to 100 events |
| `events` | filtered, paginated event log |
| `retry` | resets a failed batch and dispatches its saved photos again |
| `undo` | removes the saved set or deck cards (same rules as `/undo`) |
| `cancel` | cancels a collecting, reading or failed batch and deletes its photo rows |

The monitor never returns the bot token, webhook secret, Telegram photo file IDs
or the full raw AI payload. Photo file IDs stay in the bot tables only. Actions
are limited by the same status checks as the Telegram commands: only `failed`
batches can be retried, only `done` imports can be undone, and only
`collecting`, `awaiting_mode`, `processing` or `failed` batches can be cancelled.

## Failure handling

- The webhook secret is checked against `X-Telegram-Bot-Api-Secret-Token`.
  Requests without it get `401`.
- `update_id` is the primary key in `padanam_telegram_updates`; Telegram retries
  cannot create a second batch for the same update.
- The same `file_unique_id` cannot be added twice to one batch.
- The internal task endpoint requires an HMAC-like token derived from the bot
  token and webhook secret. It is not a public recovery endpoint.
- Queue delivery is at least once. The batch lease and `update_id` dedupe make a
  duplicate task or callback harmless.
- A lost task is recovered when the lease expires. Any later Telegram update
  schedules a recovery pass; `/status` is a convenient way to nudge it.
- In the Pages fallback, a batch that fails repeatedly (five dropped task
  attempts) is marked failed rather than retrying forever. In both modes the
  saved photos remain available for `/retry`.
- If the AI provider returns invalid JSON, marks no usable questions or times
  out, the failure message includes the reason and a **Retry** button.
- `/logs` shows the last stages for the batch, including whether the failure was
  during Telegram file download, the AI request or the Padanam save. The same
  structured events are written to the Pages Function or queue Worker logs.
- If the import is saved but the Telegram confirmation cannot be sent, the batch
  is still marked done. Use `/status` or `/undo` later.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `/api/telegram` returns `503` | Add the missing secret named in the response; redeploy |
| `/api/telegram` shows `"queue": false` | The live Pages deployment has no `TELEGRAM_TASKS` queue producer. Add it to the Pages project environment you use (**Production** or **Preview**), then create a new deployment. Deploying the Worker alone does not change this flag |
| Telegram says the webhook returned `401` | `TELEGRAM_WEBHOOK_SECRET` does not match the `secret_token` used by `set-webhook.mjs` |
| Bot does not answer at all | Run `node telegram/set-webhook.mjs --info`; check `last_error_message` and the Pages Function logs |
| Photos arrive but no mode buttons appear | Check the Pages logs for `prompt`; send `/status`, then try again |
| “Could not start the extraction task” | The Pages fallback self-request to `/api/telegram?task=...` failed. Check that the deployment URL is reachable and that Cloudflare Access is not blocking internal requests. With the queue enabled, check the queue and Worker instead |
| Photos arrive but extraction never starts | Check that the `TELEGRAM_TASKS` queue producer exists in Pages, the queue name is `padanam-telegram-tasks`, and the Worker is deployed |
| Worker logs say “not configured” | Set the same secrets on the Worker with `npx wrangler secret put ...` |
| “The scanning provider is not configured” | Save the AI provider in **Admin console → AI scanning**, or set the `SCAN_PROVIDER` variables. The Worker also needs the provider key when it is stored only in Cloudflare variables |
| Deck mode says the deck database is missing | Set `DECK_NEON_CONNECTION_STRING` on both Pages and the Worker (and redeploy) |
| “The AI model … did not finish within 25s” | The Pages fallback hit its limit. Enable the queue Worker, or raise `TELEGRAM_AI_TIMEOUT_MS` up to 27000 on Pages and up to 180000 on the Worker. A faster model still helps |
| “The AI model … did not finish within 120s” | The Worker hit its configured limit. Raise `TELEGRAM_AI_TIMEOUT_MS` on the Worker (maximum 180000), check the provider/gateway status, or switch to a faster model |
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
URL. Without a local `TELEGRAM_TASKS` queue producer, the internal task flow
uses the request URL and works through the same tunnel. To test the queue
consumer, run `npx wrangler dev` from `telegram/` in a second terminal; Wrangler
does not support a Pages producer and a Worker consumer on the same queue in one
local session.

## Files

```
telegram/config.js       environment checks and admin allow-list
telegram/api.js          Telegram Bot API and file download client
telegram/db.js           Neon state, leases, cleanup and dedupe
telegram/extract.js      page prompts, AI calls and normalization
telegram/import.js       set/deck writes, undo and tombstones
telegram/ui.js           message text, buttons and status edits
telegram/queue.js        queue producer helper
telegram/dispatch.js     queue-first task dispatch with internal HTTP fallback
telegram/flow.js         update and callback handling
telegram/tasks.js        prompt, per-photo extraction and recovery tasks
telegram/webhook.js      Pages Function entry point
telegram/worker.js       queue consumer entry point
telegram/wrangler.toml   queue consumer Worker configuration
telegram/set-webhook.mjs webhook registration helper
functions/api/telegram.js thin Pages Function route
functions/api/telegram-monitor.js admin-only monitor API for batches, events, retry, undo and cancel
web/js/bot.js admin monitor client state
web/js/views.js views.bot() and views.botBatch() monitor views
web/css/bot.css monitor layout and responsive styles
```
