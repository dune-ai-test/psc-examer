/* =========================================================
   Padanam — internal task dispatch
   A Pages Function has no Queue consumer, so the webhook
   schedules short internal requests. Each request returns 202
   immediately and processes one bounded step in waitUntil.
   The chain keeps every step inside the platform budget and
   the durable lease makes a dropped link recoverable.
   ========================================================= */

import { sha256, tokensMatch } from '../functions/_shared.js';

export async function telegramTaskToken(config) {
  return sha256('padanam-telegram-task:' + config.token + ':' + config.secret);
}

export async function isTelegramTaskRequest(request, config) {
  const header = request.headers.get('X-Padanam-Telegram-Task') || '';
  if (!header) return false;
  const expected = await telegramTaskToken(config);
  return tokensMatch(header, expected);
}

export async function dispatchTelegramTask(context, config, task, batchId) {
  let url;
  try {
    url = new URL(context.request.url);
  } catch (err) {
    return false;
  }
  url.search = '';
  url.searchParams.set('task', task);
  if (batchId) url.searchParams.set('batch', batchId);

  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 15000);
  try {
    const token = await telegramTaskToken(config);
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Padanam-Telegram-Task': token
      },
      body: JSON.stringify({ task: task, batch: batchId || '' }),
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal
    });
    /*
     * Only the task endpoint's 202 counts as dispatched. A login page or other
     * intercepting proxy may answer 200, which would otherwise look successful.
     */
    return response.status === 202;
  } catch (err) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
