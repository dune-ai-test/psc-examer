#!/usr/bin/env node
/* =========================================================
   Padanam — register or inspect the Telegram webhook
   Usage:
     node telegram/set-webhook.mjs --url https://app.example.com \
       --token 123456:ABC... --secret your-webhook-secret
     node telegram/set-webhook.mjs --info
     node telegram/set-webhook.mjs --delete
   The token and secret can also come from TELEGRAM_BOT_TOKEN and
   TELEGRAM_WEBHOOK_SECRET. PADANAM_WEB_URL can supply the URL.
   ========================================================= */

const API_BASE = 'https://api.telegram.org';
const MIN_SECRET_LENGTH = 16;
const SECRET_PATTERN = /^[A-Za-z0-9_-]+$/;

const args = parseArgs(process.argv.slice(2));

if (args.help) {
  printUsage();
  process.exit(0);
}

const token = String(args.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
if (!token) fail('Set TELEGRAM_BOT_TOKEN or pass --token.');
if (!/^\d{3,20}:[A-Za-z0-9_-]{20,}$/.test(token)) {
  fail('That bot token does not look like a Telegram bot token.');
}

if (args.info) {
  const info = await call('getWebhookInfo', {});
  printInfo(info);
  process.exit(0);
}

if (args.delete) {
  const result = await call('deleteWebhook', {
    drop_pending_updates: !!args.dropPending
  });
  console.log(result ? 'Webhook deleted.' : 'Webhook was already absent.');
  process.exit(0);
}

const secret = String(args.secret || process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
if (!secret) fail('Set TELEGRAM_WEBHOOK_SECRET or pass --secret.');
if (secret.length < MIN_SECRET_LENGTH) {
  fail('TELEGRAM_WEBHOOK_SECRET must be at least ' + MIN_SECRET_LENGTH + ' characters.');
}
if (!SECRET_PATTERN.test(secret)) {
  fail('TELEGRAM_WEBHOOK_SECRET may only use letters, numbers, underscores and dashes.');
}

let url = String(args.url || process.env.PADANAM_WEB_URL || '').trim();
if (!url) fail('Set PADANAM_WEB_URL or pass --url.');
url = normalizeWebhookUrl(url);

const result = await call('setWebhook', {
  url: url,
  secret_token: secret,
  allowed_updates: ['message', 'callback_query'],
  drop_pending_updates: !!args.dropPending
});

if (!result) fail('Telegram did not confirm the webhook.');
console.log('Webhook set to ' + url);
console.log('Allowed updates: message, callback_query');
if (args.dropPending) console.log('Pending updates were dropped.');

/* ── Helpers ───────────────────────────────────────────── */
async function call(method, payload) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 15000);
  let response;
  let text = '';

  try {
    response = await fetch(API_BASE + '/bot' + token + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
      signal: controller.signal
    });
    text = await response.text();
  } catch (err) {
    if (err && err.name === 'AbortError') fail('Telegram did not respond in time.');
    fail('Could not reach Telegram: ' + redact(err && err.message ? err.message : 'network error'));
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (err) { data = null; }
  }
  if (!response.ok || !data || data.ok !== true) {
    const description = data && data.description
      ? String(data.description)
      : 'HTTP ' + response.status;
    fail('Telegram rejected ' + method + ': ' + redact(description));
  }
  return data.result;
}

function normalizeWebhookUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch (err) {
    fail('The webhook URL is not a valid URL.');
  }
  if (parsed.protocol !== 'https:') {
    fail('Telegram requires an HTTPS webhook URL.');
  }
  if (parsed.username || parsed.password) {
    fail('Do not put credentials in the webhook URL.');
  }
  parsed.hash = '';
  parsed.search = '';

  const path = parsed.pathname.replace(/\/+$/, '');
  if (!path) {
    parsed.pathname = '/api/telegram';
  } else if (!/\/api\/telegram$/i.test(path)) {
    parsed.pathname = path + '/api/telegram';
  } else {
    parsed.pathname = path;
  }
  return parsed.toString();
}

function printInfo(info) {
  if (!info) {
    console.log('Telegram returned no webhook information.');
    return;
  }
  const lines = [
    'Webhook URL: ' + (info.url || '(not set)'),
    'Pending updates: ' + (Number(info.pending_update_count) || 0),
    'Allowed updates: ' + (Array.isArray(info.allowed_updates) && info.allowed_updates.length
      ? info.allowed_updates.join(', ')
      : '(all)')
  ];
  if (info.last_error_date) {
    const when = new Date(Number(info.last_error_date) * 1000);
    lines.push('Last error: ' + (isNaN(when.getTime()) ? info.last_error_date : when.toISOString()));
    if (info.last_error_message) lines.push('Message: ' + redact(info.last_error_message));
  }
  console.log(lines.join('\n'));
}

function parseArgs(argv) {
  const out = { dropPending: false };
  for (let index = 0; index < argv.length; index += 1) {
    const item = String(argv[index] || '');
    if (!item) continue;
    if (item === '--help' || item === '-h') { out.help = true; continue; }
    if (item === '--info') { out.info = true; continue; }
    if (item === '--delete') { out.delete = true; continue; }
    if (item === '--drop-pending') { out.dropPending = true; continue; }

    const match = item.match(/^--(url|token|secret)(?:=(.*))?$/);
    if (match) {
      const key = match[1];
      let value = match[2];
      if (value === undefined) {
        index += 1;
        value = argv[index];
      }
      if (value === undefined || value === '') fail('--' + key + ' needs a value.');
      out[key] = String(value);
      continue;
    }

    fail('Unknown option: ' + item);
  }
  return out;
}

function printUsage() {
  console.log([
    'Usage:',
    '  node telegram/set-webhook.mjs --url https://app.example.com --token <token> --secret <secret>',
    '  node telegram/set-webhook.mjs --info',
    '  node telegram/set-webhook.mjs --delete [--drop-pending]',
    '',
    'Environment variables:',
    '  TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, PADANAM_WEB_URL',
    '',
    'If the URL does not end in /api/telegram, that path is appended.'
  ].join('\n'));
}

function redact(value) {
  return String(value || '')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot')
    .replace(/\d{3,20}:[A-Za-z0-9_-]{20,}/g, 'bot:token');
}

function fail(message) {
  console.error('Error: ' + redact(message));
  process.exit(1);
}
