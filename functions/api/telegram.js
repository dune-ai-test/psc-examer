/* =========================================================
   Padanam — Telegram bot webhook
   This is a thin Pages Function. All bot code lives in the
   repository-level telegram/ folder.
   ========================================================= */

import { handleTelegramRequest } from '../../telegram/webhook.js';

export function onRequest(context) {
  return handleTelegramRequest(context);
}
