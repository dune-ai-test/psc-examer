/* =========================================================
   Padanam — Telegram bot configuration
   Read-only view of the Pages environment. Nothing in this
   module is ever sent back to Telegram or to a browser.
   ========================================================= */

import { databaseConfig, deckDatabaseConfig } from '../functions/_shared.js';

const MAX_IMAGES = 8;
const MIN_WEBHOOK_SECRET = 16;

export function telegramConfig(env, requestUrl) {
  const token = clean(env && env.TELEGRAM_BOT_TOKEN);
  const secret = clean(env && env.TELEGRAM_WEBHOOK_SECRET);
  const adminIds = parseAdminIds(env && env.TELEGRAM_ADMIN_IDS);
  const maxImages = clampInt(env && env.TELEGRAM_MAX_IMAGES, 1, MAX_IMAGES, MAX_IMAGES);
  const database = databaseConfig(env);
  const deckDatabase = deckDatabaseConfig(env);

  let origin = normalizeOrigin(env && env.PADANAM_WEB_URL);
  if (!origin) {
    try {
      origin = new URL(String(requestUrl || '')).origin;
    } catch (err) {
      origin = '';
    }
  }

  const errors = [];
  if (!token) errors.push('Set TELEGRAM_BOT_TOKEN in Cloudflare Pages.');
  if (!secret) {
    errors.push('Set TELEGRAM_WEBHOOK_SECRET in Cloudflare Pages.');
  } else if (secret.length < MIN_WEBHOOK_SECRET) {
    errors.push('TELEGRAM_WEBHOOK_SECRET must be at least ' + MIN_WEBHOOK_SECRET + ' characters.');
  } else if (!/^[A-Za-z0-9_-]+$/.test(secret)) {
    errors.push('TELEGRAM_WEBHOOK_SECRET may only use letters, numbers, underscores and dashes.');
  }
  if (!adminIds.length) errors.push('Set TELEGRAM_ADMIN_IDS to the numeric Telegram IDs allowed to use the bot.');
  if (!database.configured) {
    errors.push(database.error || 'Set NEON_CONNECTION_STRING in Cloudflare Pages.');
  }

  return {
    token: token,
    secret: secret,
    adminIds: adminIds,
    maxImages: maxImages,
    origin: origin,
    database: database,
    deckDatabase: deckDatabase,
    errors: errors,
    configured: errors.length === 0
  };
}

export function isTelegramAdmin(config, userId) {
  const id = String(userId || '').trim();
  return !!id && config.adminIds.indexOf(id) >= 0;
}

export function publicTelegramStatus(config) {
  return {
    ok: config.configured,
    configured: config.configured,
    maxImages: config.maxImages,
    admins: config.adminIds.length,
    deckDatabase: config.deckDatabase.configured,
    error: config.errors.join(' ')
  };
}

function parseAdminIds(value) {
  const seen = Object.create(null);
  return String(value || '')
    .split(/[\s,;]+/)
    .map(function (item) { return item.trim(); })
    .filter(function (item) {
      if (!/^\d{3,20}$/.test(item) || seen[item]) return false;
      seen[item] = true;
      return true;
    });
}

function normalizeOrigin(value) {
  const raw = clean(value);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : '';
  } catch (err) {
    return '';
  }
}

function clampInt(value, min, max, fallback) {
  const number = parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function clean(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}
