/* =========================================================
   Padanam — Telegram update flow
   The webhook response is sent before any slow work. This
   module only performs quick database/Telegram operations and
   schedules the extraction chain; it never waits on the AI
   provider inside the webhook request.
   ========================================================= */

import {
  answerCallbackQuery,
  callbackButton,
  editMessageText,
  inlineKeyboard,
  sendMessage
} from './api.js';
import {
  addBatchPhoto,
  claimBatchMode,
  claimBatchUndo,
  cleanError,
  cleanText,
  deleteBatchPhotos,
  expireBatch,
  finishBatchUndo,
  getBatch,
  getTelegramEvents,
  latestActiveBatch,
  latestAnyBatch,
  latestDoneBatch,
  latestFailedBatch,
  logTelegramEvent,
  markBatchCancelled,
  markBatchFailed,
  openBatchForPhoto,
  photoCount,
  releaseBatchPromptLock,
  resetBatchForRetry,
  restoreBatchDone
} from './db.js';
import { dispatchTelegramTask } from './dispatch.js';
import { undoTelegramImport } from './import.js';
import {
  cancelledMessage,
  failureMessage,
  helpText,
  logsText,
  modeKeyboard,
  modePromptText,
  plural,
  sendOrEditStatus,
  startText,
  statusText,
  undoneMessage
} from './ui.js';
import { isTelegramAdmin } from './config.js';

const IMAGE_MIME = /^image\/(jpeg|jpg|png|webp)$/i;
const PHOTO_MAX_SIDE = 1600;
const PHOTO_MIN_SIDE = 1280;
const DENY_TTL_MS = 10 * 60 * 1000;
const deniedChats = new Map();

export async function processTelegramUpdate(context, config, update) {
  if (!update || typeof update !== 'object') return;
  if (update.message) return handleMessage(context, config, update.message);
  if (update.callback_query) return handleCallback(context, config, update.callback_query);
}

/* ── Messages ─────────────────────────────────────────── */
async function handleMessage(context, config, message) {
  const from = message && message.from;
  const chat = message && message.chat;
  if (!from || from.is_bot || !chat || !message.message_id) return;

  if (chat.type !== 'private') {
    await sendDenied(config, chat.id, 'Use me in a private chat. Group and channel chats are not supported.');
    return;
  }

  if (!isTelegramAdmin(config, from.id)) {
    await sendDenied(
      config,
      chat.id,
      'This bot is private to the Padanam admin.\n\nYour Telegram ID: ' + from.id +
        '\nAsk the admin to add it to TELEGRAM_ADMIN_IDS.'
    );
    return;
  }

  const text = String(message.text || '').trim();
  if (text) {
    const command = text.split(/\s+/)[0].toLowerCase().replace(/@[a-z0-9_]+$/i, '');
    if (command === '/start') {
      await sendNotice(config, chat.id, startText());
      return;
    }
    if (command === '/help') {
      await sendNotice(config, chat.id, helpText());
      return;
    }
    if (command === '/id') {
      await sendNotice(
        config,
        chat.id,
        'Chat ID: ' + chat.id + '\nYour Telegram ID: ' + from.id
      );
      return;
    }
    if (command === '/cancel') {
      await cancelOpenBatch(context, config, chat.id, from.id, null);
      return;
    }
    if (command === '/status') {
      await sendStatus(config, chat.id, from.id);
      return;
    }
    if (command === '/logs') {
      await sendLogs(config, chat.id, from.id, text);
      return;
    }
    if (command === '/retry') {
      await retryLastBatch(context, config, chat.id, from.id, null);
      return;
    }
    if (command === '/undo') {
      await undoLastBatch(context, config, chat.id, from.id, null);
      return;
    }
    if (text.charAt(0) === '/') {
      await sendNotice(config, chat.id, 'Unknown command.\n\n' + helpText());
      return;
    }
  }

  const photo = pickPhoto(message);
  if (!photo) {
    await sendNotice(
      config,
      chat.id,
      'Forward a photo of a question paper, or send /help for commands.'
    );
    return;
  }

  const now = Date.now();
  let batch;
  try {
    batch = await openBatchForPhoto(config, chat.id, from.id, now);
  } catch (err) {
    batch = null;
  }
  if (!batch) {
    await sendNotice(config, chat.id, 'Could not start a batch. Try again in a moment.');
    return;
  }

  const existing = await photoCount(config, batch.id);
  if (existing >= config.maxImages) {
    await sendNotice(
      config,
      chat.id,
      'This batch already has ' + config.maxImages + ' photos, the maximum. ' +
        'Choose Question set or Deck cards above, or send /cancel and start a new batch.'
    );
    return;
  }

  const added = await addBatchPhoto(
    config,
    batch.id,
    photo,
    cleanText(message.caption, 160),
    now
  );
  if (!added.batch) {
    await sendNotice(config, chat.id, 'Could not save that photo. Try again in a moment.');
    return;
  }

  await logTelegramEvent(config, added.batch.id, 'batch.photo', {
    count: added.count,
    added: added.added,
    status: added.batch.status,
    messageId: photo.messageId,
    mime: photo.mimeType,
    width: photo.width,
    height: photo.height
  });

  const shown = Math.min(added.count, config.maxImages);
  if (added.count > config.maxImages) {
    await sendNotice(
      config,
      chat.id,
      'Only the first ' + config.maxImages + ' photos in a batch are read. The extra photo was ignored.'
    );
  }

  if (added.batch.status === 'awaiting_mode' && added.batch.prompt_message_id) {
    try {
      await editMessageText(
        config,
        added.batch.chat_id,
        added.batch.prompt_message_id,
        modePromptText(shown),
        modeKeyboard(added.batch.id)
      );
      return;
    } catch (err) {
      /* Fall through and let the prompt task refresh the message. */
    }
  }

  const dispatched = await dispatchTelegramTask(context, config, 'prompt', added.batch.id);
  if (!dispatched) {
    await releaseBatchPromptLock(config, added.batch.id, 'Could not schedule the mode prompt.', Date.now());
  }
}

function pickPhoto(message) {
  const photos = Array.isArray(message.photo) ? message.photo.filter(function (item) {
    return item && item.file_id;
  }) : [];
  if (photos.length) {
    const best = pickPhotoSize(photos);
    if (!best) return null;
    return {
      messageId: message.message_id,
      fileId: best.file_id,
      fileUniqueId: best.file_unique_id || best.file_id,
      width: best.width || 0,
      height: best.height || 0,
      mimeType: 'image/jpeg',
      fileName: ''
    };
  }

  const document = message.document;
  if (document && document.file_id && IMAGE_MIME.test(String(document.mime_type || ''))) {
    if (Number(document.file_size) > 20 * 1024 * 1024) return null;
    const mimeType = String(document.mime_type).toLowerCase();
    return {
      messageId: message.message_id,
      fileId: document.file_id,
      fileUniqueId: document.file_unique_id || document.file_id,
      width: 0,
      height: 0,
      mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
      fileName: cleanText(document.file_name, 100)
    };
  }

  return null;
}

function pickPhotoSize(photos) {
  const sorted = photos.slice().sort(function (a, b) {
    return photoSide(a) - photoSide(b);
  });
  const under = sorted.filter(function (item) {
    return photoSide(item) <= PHOTO_MAX_SIDE;
  });
  const best = under.length ? under[under.length - 1] : sorted[0];
  if (!best) return null;

  if (photoSide(best) < PHOTO_MIN_SIDE) {
    const over = sorted.filter(function (item) {
      return photoSide(item) > PHOTO_MAX_SIDE;
    });
    if (over.length) return over[0];
  }
  return best;
}

function photoSide(photo) {
  return Math.max(Number(photo && photo.width) || 0, Number(photo && photo.height) || 0);
}

/* ── Callback buttons ─────────────────────────────────── */
async function handleCallback(context, config, query) {
  if (!query || !query.id || !query.from) return;
  const data = String(query.data || '');
  const chat = query.message && query.message.chat;
  const chatId = chat ? chat.id : (query.from.id || 0);

  if (chat && chat.type !== 'private') {
    await answerCallbackQuery(config, query.id, 'Use me in a private chat.');
    return;
  }
  if (!isTelegramAdmin(config, query.from.id)) {
    await answerCallbackQuery(config, query.id, 'This bot is private to the Padanam admin.');
    return;
  }

  const parts = data.split(':');
  const action = parts[0] || '';
  const batchId = parts[parts.length - 1] || '';

  if (action === 'mode' && (parts[1] === 'set' || parts[1] === 'deck') && batchId) {
    return chooseMode(context, config, query, parts[1], batchId);
  }
  if (action === 'cancel' && batchId) {
    return cancelOpenBatch(context, config, chatId, query.from.id, query.id, batchId);
  }
  if (action === 'retry' && batchId) {
    return retryLastBatch(context, config, chatId, query.from.id, query.id, batchId);
  }
  if (action === 'undo' && batchId) {
    return undoLastBatch(context, config, chatId, query.from.id, query.id, batchId);
  }

  await answerCallbackQuery(config, query.id, 'Unknown action.');
}

async function chooseMode(context, config, query, mode, batchId) {
  if (mode === 'deck' && !config.deckDatabase.configured) {
    await logTelegramEvent(config, batchId, 'mode.deck_missing', {});
    await answerCallbackQuery(
      config,
      query.id,
      'Deck cards need DECK_NEON_CONNECTION_STRING in Cloudflare Pages. Choose Question set, or ask the admin to configure it.',
      true
    );
    return;
  }

  const now = Date.now();
  let batch = await claimBatchMode(config, batchId, mode, now);
  if (!batch) {
    const fresh = await getBatch(config, batchId);
    let message = 'This batch is no longer open. Send the photos again.';
    if (fresh && fresh.status === 'processing') message = 'Already reading these photos.';
    else if (fresh && fresh.status === 'done') message = 'This batch is already saved. Use Undo if needed.';
    else if (fresh && fresh.status === 'awaiting_mode') {
      await expireBatch(config, batchId, now);
      message = 'This batch expired. Send the photos again.';
    }
    await answerCallbackQuery(config, query.id, message);
    return;
  }

  const count = Math.min(await photoCount(config, batchId), config.maxImages);
  await logTelegramEvent(config, batch.id, 'mode.selected', { mode: mode, photos: count });
  await answerCallbackQuery(config, query.id, 'Reading ' + plural(count, 'photo') + '…');
  await sendOrEditStatus(config, batch, statusText(batch, count), null).catch(function () { return 0; });

  const dispatched = await dispatchTelegramTask(context, config, 'run', batch.id);
  if (!dispatched) {
    const failed = await markBatchFailed(config, batch.id, 'Could not start the extraction task.', Date.now());
    const view = failed || batch;
    const failure = failureMessage(batch.id, 'Could not start the extraction task.');
    await sendOrEditStatus(config, view, failure.text, failure.keyboard).catch(function () { return 0; });
  }
}

async function cancelOpenBatch(context, config, chatId, userId, callbackId, batchId) {
  let batch = batchId ? await getBatch(config, batchId) : await latestActiveBatch(config, chatId, userId);
  if (batch && !ownsBatch(batch, chatId, userId)) batch = null;
  if (!batch) {
    if (callbackId) await answerCallbackQuery(config, callbackId, 'No open batch.');
    else await sendNotice(config, chatId, 'No open batch to cancel.');
    return;
  }
  if (batch.status === 'done') {
    if (callbackId) await answerCallbackQuery(config, callbackId, 'Already saved. Use Undo to remove it.');
    else await sendNotice(config, chatId, 'That batch is already saved. Send /undo to remove it.');
    return;
  }

  const cancelled = await markBatchCancelled(config, batch.id, Date.now());
  if (!cancelled) {
    if (callbackId) await answerCallbackQuery(config, callbackId, 'This batch cannot be cancelled.');
    return;
  }
  await deleteBatchPhotos(config, cancelled.id).catch(function () { return null; });
  await logTelegramEvent(config, cancelled.id, 'batch.cancelled', {});
  if (callbackId) await answerCallbackQuery(config, callbackId, 'Batch cancelled.');
  await sendOrEditStatus(config, cancelled, cancelledMessage(), null).catch(function () { return 0; });
}

async function retryLastBatch(context, config, chatId, userId, callbackId, batchId) {
  let batch = batchId ? await getBatch(config, batchId) : await latestFailedBatch(config, chatId, userId);
  if (batch && !ownsBatch(batch, chatId, userId)) batch = null;
  if (!batch) {
    if (callbackId) await answerCallbackQuery(config, callbackId, 'No failed batch to retry.');
    else await sendNotice(config, chatId, 'No failed batch to retry.');
    return;
  }
  if (batch.status !== 'failed') {
    const message = batch.status === 'processing'
      ? 'Still reading these photos.'
      : 'This batch cannot be retried. Send the photos again.';
    if (callbackId) await answerCallbackQuery(config, callbackId, message);
    else await sendNotice(config, chatId, message);
    return;
  }

  const retried = await resetBatchForRetry(config, batch.id, Date.now());
  if (!retried) {
    if (callbackId) await answerCallbackQuery(config, callbackId, 'This batch cannot be retried.');
    return;
  }

  const count = Math.min(await photoCount(config, retried.id), config.maxImages);
  if (!count) {
    await markBatchFailed(config, retried.id, 'The photos are no longer available. Send them again.', Date.now());
    if (callbackId) await answerCallbackQuery(config, callbackId, 'Send the photos again.');
    else await sendNotice(config, chatId, 'The photos are no longer available. Send them again.');
    return;
  }

  await logTelegramEvent(config, retried.id, 'batch.retry', { photos: count });
  if (callbackId) await answerCallbackQuery(config, callbackId, 'Retrying…');
  await sendOrEditStatus(config, retried, statusText(retried, count), null).catch(function () { return 0; });
  const dispatched = await dispatchTelegramTask(context, config, 'run', retried.id);
  if (!dispatched) {
    const failed = await markBatchFailed(config, retried.id, 'Could not start the extraction task.', Date.now());
    const failure = failureMessage(retried.id, 'Could not start the extraction task.');
    await sendOrEditStatus(config, failed || retried, failure.text, failure.keyboard).catch(function () { return 0; });
  }
}

async function undoLastBatch(context, config, chatId, userId, callbackId, batchId) {
  let batch = batchId ? await getBatch(config, batchId) : await latestDoneBatch(config, chatId, userId);
  if (batch && !ownsBatch(batch, chatId, userId)) batch = null;
  if (!batch) {
    if (callbackId) await answerCallbackQuery(config, callbackId, 'No saved import to undo.');
    else await sendNotice(config, chatId, 'No saved import to undo.');
    return;
  }

  const claimed = await claimBatchUndo(config, batch.id, Date.now());
  if (!claimed) {
    const fresh = await getBatch(config, batch.id);
    let message = 'This import cannot be undone.';
    if (fresh && fresh.status === 'undone') message = 'This import was already removed.';
    else if (fresh && fresh.status === 'undoing') {
      message = 'The previous undo is still finishing. Try again in a minute.';
    }
    if (callbackId) await answerCallbackQuery(config, callbackId, message);
    else await sendNotice(config, chatId, message);
    return;
  }

  await logTelegramEvent(config, claimed.id, 'undo.start', { kind: claimed.result_kind });
  if (callbackId) await answerCallbackQuery(config, callbackId, 'Removing the import…');
  await sendOrEditStatus(config, claimed, 'Removing the saved import…', null).catch(function () { return 0; });

  try {
    const result = await undoTelegramImport(context.env, claimed);
    await finishBatchUndo(config, claimed.id, Date.now());
    await deleteBatchPhotos(config, claimed.id).catch(function () { return null; });
    await logTelegramEvent(config, claimed.id, 'undo.done', {
      kind: result.kind,
      deleted: result.deleted
    });
    await sendOrEditStatus(config, claimed, undoneMessage(result), null).catch(function () { return 0; });
  } catch (err) {
    await logTelegramEvent(config, claimed.id, 'undo.error', {
      error: err && err.message ? err.message : 'Undo failed.'
    });
    const restored = await restoreBatchDone(config, claimed.id, err && err.message ? err.message : 'Undo failed.', Date.now());
    const view = restored || claimed;
    await sendOrEditStatus(
      config,
      view,
      'Could not undo this import\n\n' + cleanError(err && err.message ? err.message : 'Undo failed.'),
      inlineKeyboard([[callbackButton('Try undo again', 'undo:' + claimed.id)]])
    ).catch(function () { return 0; });
  }
}

/* ── Commands ─────────────────────────────────────────── */
function ownsBatch(batch, chatId, userId) {
  return !!batch &&
    Number(batch.chat_id) === Number(chatId) &&
    Number(batch.user_id) === Number(userId);
}

async function sendStatus(config, chatId, userId) {
  const batch = await latestActiveBatch(config, chatId, userId) ||
    await latestFailedBatch(config, chatId, userId) ||
    await latestDoneBatch(config, chatId, userId);
  if (!batch) {
    await sendNotice(config, chatId, 'No open batch. Forward photos to start one.');
    return;
  }
  const count = Math.min(await photoCount(config, batch.id), config.maxImages);
  await sendNotice(config, chatId, statusText(batch, count));
}

async function sendLogs(config, chatId, userId, text) {
  const parts = String(text || '').trim().split(/\s+/);
  const requested = parts[1] || '';
  let batch;

  if (requested) {
    if (!/^b_[a-z0-9]{6,40}$/.test(requested)) {
      await sendNotice(config, chatId, 'Usage: /logs or /logs b_<batch-id>');
      return;
    }
    batch = await getBatch(config, requested);
    if (batch && !ownsBatch(batch, chatId, userId)) batch = null;
    if (!batch) {
      await sendNotice(config, chatId, 'No batch found with that ID.');
      return;
    }
  } else {
    batch = await latestAnyBatch(config, chatId, userId);
  }

  if (!batch) {
    await sendNotice(config, chatId, 'No batch yet. Forward photos first.');
    return;
  }

  const events = await getTelegramEvents(config, batch.id, 15).catch(function () { return []; });
  await sendNotice(config, chatId, logsText(batch, events));
}

async function sendDenied(config, chatId, text) {
  const until = deniedChats.get(chatId) || 0;
  if (Date.now() < until) return;
  deniedChats.set(chatId, Date.now() + DENY_TTL_MS);
  await sendNotice(config, chatId, text);
}

async function sendNotice(config, chatId, text) {
  try {
    await sendMessage(config, chatId, text);
  } catch (err) {
    /* A blocked bot or deleted chat should not fail the webhook. */
  }
}
