/* =========================================================
   Padanam — internal task dispatch
   When TELEGRAM_TASKS is bound, tasks go to the queue consumer
   Worker for long AI calls. Otherwise the webhook falls back
   to short internal requests, each processing one bounded step
   in waitUntil. The durable lease makes a dropped link
   recoverable in both modes.
   ========================================================= */

import { sha256, tokensMatch } from '../functions/_shared.js';
import { enqueueTelegramTask } from './queue.js';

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
  const queued = await enqueueTelegramTask(context && context.env, task, batchId);
  if (queued) return true;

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
