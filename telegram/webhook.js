/* =========================================================
   Padanam — Telegram webhook entry
   POST /api/telegram              Telegram updates
   GET  /api/telegram              safe configuration status
   POST /api/telegram?task=...     internal chained tasks
   The webhook stores the update durably and returns 200 before
   any AI work. Slow extraction runs in short internal tasks.
   ========================================================= */

import { json, readBody, tokensMatch } from '../functions/_shared.js';
import { telegramConfig, publicTelegramStatus } from './config.js';
import {
  claimTelegramUpdate,
  ensureTelegramSchema,
  markTelegramUpdate,
  releaseTelegramUpdate
} from './db.js';
import { dispatchTelegramTask, isTelegramTaskRequest } from './dispatch.js';
import { processTelegramUpdate } from './flow.js';
import { failTelegramTaskBatch, runTelegramTask } from './tasks.js';
import { answerCallbackQuery, sendMessage } from './api.js';

const MAX_UPDATE_BYTES = 1024 * 1024;
const TASK_NAMES = ['prompt', 'run', 'recover'];
const BATCH_ID = /^b_[a-z0-9]{6,40}$/;

export async function handleTelegramRequest(context) {
  const request = context.request;
  const config = telegramConfig(context.env, request.url);

  if (request.method === 'GET') {
    return json(publicTelegramStatus(config), config.configured ? 200 : 503);
  }
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed.' }, 405, { Allow: 'GET, POST' });
  }
  if (!config.configured) {
    return json({ error: config.errors.join(' ') }, 503);
  }

  const url = new URL(request.url);
  const task = String(url.searchParams.get('task') || '').trim();
  if (task) return handleTask(context, config, task, String(url.searchParams.get('batch') || ''));

  const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!(await tokensMatch(secret, config.secret))) {
    return json({ error: 'Unauthorized.' }, 401);
  }

  let update;
  try {
    update = await readBody(request, MAX_UPDATE_BYTES, 'The Telegram update');
  } catch (err) {
    return json({ error: err.message || 'Send a JSON update.' }, 400);
  }
  if (!update || !update.update_id) {
    return json({ ok: true, ignored: true }, 200);
  }

  let claimed = false;
  try {
    await ensureTelegramSchema(config);
    claimed = await claimTelegramUpdate(config, update, Date.now());
  } catch (err) {
    return json({ error: 'The Telegram update could not be stored.' }, 500);
  }
  if (!claimed) return json({ ok: true, duplicate: true }, 200);

  context.waitUntil(handleClaimedUpdate(context, config, update));
  return json({ ok: true }, 200);
}

async function handleTask(context, config, task, batchId) {
  if (!(await isTelegramTaskRequest(context.request, config))) {
    return json({ error: 'Forbidden.' }, 403);
  }
  if (TASK_NAMES.indexOf(task) < 0) {
    return json({ error: 'Unknown task.' }, 400);
  }
  if (batchId && !BATCH_ID.test(batchId)) {
    return json({ error: 'Invalid batch.' }, 400);
  }
  if (task !== 'recover' && !batchId) {
    return json({ error: 'This task needs a batch.' }, 400);
  }

  context.waitUntil(
    runTelegramTask(context, config, task, batchId).catch(async function (err) {
      if (batchId) {
        await failTelegramTaskBatch(
          config,
          batchId,
          err && err.message ? err.message : 'The Telegram task failed.'
        ).catch(function () { return null; });
      }
    })
  );
  return json({ ok: true, accepted: true }, 202);
}

async function handleClaimedUpdate(context, config, update) {
  try {
    await processTelegramUpdate(context, config, update);
    await markTelegramUpdate(config, update.update_id, 'done', '', Date.now());
  } catch (err) {
    await releaseTelegramUpdate(
      config,
      update.update_id,
      err && err.message ? err.message : 'The update could not be processed.',
      Date.now()
    ).catch(function () { return null; });
    await notifyFailure(config, update);
  } finally {
    await dispatchTelegramTask(context, config, 'recover', '');
  }
}

async function notifyFailure(config, update) {
  try {
    if (update.message && update.message.chat && update.message.chat.id) {
      await sendMessage(
        config,
        update.message.chat.id,
        'Could not process that update. Please try again.'
      );
    } else if (update.callback_query) {
      await answerCallbackQuery(
        config,
        update.callback_query.id,
        'Could not process that. Try again.'
      );
    }
  } catch (err) {
    /* Notification is best effort. */
  }
}
