/* =========================================================
   Padanam — Telegram background task runner
   The public webhook returns immediately and calls one of
   these tasks through /api/telegram?task=...
   Each task does one bounded piece of work and schedules the
   next task. A processing lease makes a lost link retryable.
   ========================================================= */

import {
  claimBatchRun,
  claimStaleUpdate,
  cleanError,
  duePromptBatches,
  exhaustedProcessingBatches,
  getBatch,
  logTelegramEvent,
  markBatchDone,
  markBatchFailed,
  markTelegramUpdate,
  releaseTelegramUpdate,
  maybeCleanupTelegramData,
  nextBatchPhoto,
  photoCount,
  releaseBatchPromptLock,
  restoreBatchDone,
  saveBatchPromptMessage,
  saveBatchStep,
  staleProcessingBatches,
  staleTelegramUpdates,
  staleUndoingBatches,
  lockBatchPrompt,
  deleteBatchPhotos
} from './db.js';
import { downloadTelegramFile, getTelegramFile, sendChatAction } from './api.js';
import { dispatchTelegramTask } from './dispatch.js';
import { extractTelegramPage, finalizeExtraction, mergePageResult } from './extract.js';
import { processTelegramUpdate } from './flow.js';
import { saveDeckCards, saveQuestionSet, undoTelegramImport } from './import.js';
import {
  failureMessage,
  modeKeyboard,
  modePromptText,
  savedMessage,
  sendOrEditStatus,
  statusText
} from './ui.js';

export async function runTelegramTask(context, config, task, batchId) {
  if (task === 'prompt' && batchId) return promptBatch(context, config, batchId);
  if (task === 'run' && batchId) return runBatchStep(context, config, batchId);
  if (task === 'recover') return recoverTelegramWork(context, config);
}

/* ── Mode prompt ──────────────────────────────────────── */
async function promptBatch(context, config, batchId) {
  const now = Date.now();
  let batch = await getBatch(config, batchId);
  if (!batch || (batch.status !== 'collecting' && batch.status !== 'awaiting_mode')) return;

  if (batch.status === 'collecting' && batch.prompt_due_ms > now) {
    await sleep(Math.min(batch.prompt_due_ms - now + 150, 5000));
    batch = await getBatch(config, batchId);
    if (!batch || (batch.status !== 'collecting' && batch.status !== 'awaiting_mode')) return;
    if (batch.status === 'collecting' && batch.prompt_due_ms > Date.now()) return;
  }

  const locked = await lockBatchPrompt(config, batchId, Date.now());
  if (!locked) return;

  try {
    const count = Math.min(await photoCount(config, batchId), config.maxImages);
    if (!count) {
      await releaseBatchPromptLock(config, batchId, 'No photos in this batch.', Date.now());
      return;
    }

    const message = await sendOrEditStatus(
      config,
      locked,
      modePromptText(count),
      modeKeyboard(batchId)
    );
    if (!message) {
      await releaseBatchPromptLock(config, batchId, 'Could not send the mode prompt.', Date.now());
      return;
    }
    await saveBatchPromptMessage(config, batchId, message, Date.now());
    await logTelegramEvent(config, batchId, 'prompt.sent', {
      photos: count,
      messageId: message
    });
  } catch (err) {
    await logTelegramEvent(config, batchId, 'prompt.error', {
      error: err && err.message ? err.message : 'Could not send the mode prompt.'
    });
    await releaseBatchPromptLock(
      config,
      batchId,
      err && err.message ? err.message : 'Could not send the mode prompt.',
      Date.now()
    ).catch(function () { return null; });
  }
}

/* ── Extract one photo ────────────────────────────────── */
async function runBatchStep(context, config, batchId) {
  const batch = await claimBatchRun(config, batchId, Date.now());
  if (!batch) return;

  const total = Math.min(await photoCount(config, batchId), config.maxImages);
  if (!total) {
    await logTelegramEvent(config, batch.id, 'batch.error', {
      stage: 'prepare',
      error: 'The photos for this batch are no longer available.'
    });
    await failBatchSafely(config, batch, 'The photos for this batch are no longer available. Send them again.');
    return;
  }
  if (batch.processed_count >= total) {
    return finalizeBatch(context, config, batch);
  }

  const photo = await nextBatchPhoto(config, batchId, batch.processed_count);
  if (!photo) {
    return finalizeBatch(context, config, batch);
  }

  await sendOrEditStatus(config, batch, statusText(batch, total), null).catch(function () { return 0; });
  await sendChatAction(config, batch.chat_id, 'typing');

  const runStarted = Date.now();
  let stage = 'prepare';
  await logTelegramEvent(config, batch.id, 'run.start', {
    index: batch.processed_count,
    total: total,
    attempts: batch.attempts
  });

  try {
    stage = 'telegram.file';
    const fileStarted = Date.now();
    const file = await getTelegramFile(config, photo.fileId);
    if (!file || !file.file_path) {
      throw new Error('Telegram did not return this photo. Send it again.');
    }
    await logTelegramEvent(config, batch.id, 'telegram.file', {
      ms: Date.now() - fileStarted,
      size: Number(file.file_size) || 0
    });

    stage = 'telegram.download';
    const downloadStarted = Date.now();
    const download = await downloadTelegramFile(config, file.file_path);
    await logTelegramEvent(config, batch.id, 'telegram.download', {
      ms: Date.now() - downloadStarted,
      bytes: download.size,
      base64Length: download.base64.length
    });

    stage = 'ai.extract';
    const aiStarted = Date.now();
    const page = await extractTelegramPage(
      context.env,
      batch,
      { mimeType: photo.mimeType || 'image/jpeg', base64: download.base64 },
      batch.processed_count,
      total,
      async function (info) {
        await logTelegramEvent(config, batch.id, 'ai.start', {
          index: batch.processed_count,
          imageBytes: download.size,
          provider: info.provider,
          model: info.model,
          host: info.host,
          ready: info.ready,
          timeoutMs: info.timeoutMs
        });
      }
    );
    await logTelegramEvent(config, batch.id, 'ai.done', {
      ms: Date.now() - aiStarted,
      questions: page && Array.isArray(page.questions) ? page.questions.length : 0,
      cards: page && Array.isArray(page.cards) ? page.cards.length : 0,
      title: page && page.title ? page.title : ''
    });

    stage = 'batch.save';
    const merged = mergePageResult(batch.result_json, page, batch.processed_count);
    const saved = await saveBatchStep(
      config,
      batch.id,
      batch.processed_count + 1,
      merged,
      Date.now()
    );
    if (!saved) return;

    await logTelegramEvent(config, batch.id, 'step.saved', {
      processed: batch.processed_count + 1,
      total: total,
      ms: Date.now() - runStarted
    });

    const dispatched = await dispatchTelegramTask(context, config, 'run', batch.id);
    if (!dispatched) {
      await logTelegramEvent(config, batch.id, 'step.dispatch_error', {
        processed: batch.processed_count + 1
      });
      await failBatchSafely(config, saved, 'Could not schedule the next photo.');
    }
  } catch (err) {
    const message = err && err.message ? err.message : 'The AI provider could not read this photo.';
    await logTelegramEvent(config, batch.id, 'batch.error', {
      stage: stage,
      error: message,
      ms: Date.now() - runStarted
    });
    await failBatchSafely(config, batch, stageError(stage, message));
  }
}

/* ── Validate and save ────────────────────────────────── */
async function finalizeBatch(context, config, claimed) {
  const batch = await getBatch(config, claimed.id);
  if (!batch || batch.status !== 'processing') return;

  const total = Math.min(await photoCount(config, batch.id), config.maxImages);
  if (batch.processed_count < total) {
    await dispatchTelegramTask(context, config, 'run', batch.id);
    return;
  }

  const extraction = finalizeExtraction(
    batch.result_json,
    batch.mode,
    batch.title_hint,
    fallbackTitle(batch.mode)
  );
  const hasItems = batch.mode === 'deck' ? extraction.cards.length : extraction.questions.length;
  if (!hasItems) {
    await logTelegramEvent(config, batch.id, 'batch.error', {
      stage: 'extract.empty',
      mode: batch.mode
    });
    await failBatchSafely(
      config,
      batch,
      batch.mode === 'deck'
        ? 'No question-and-answer cards were found. Make sure the questions and answers are readable.'
        : 'No multiple-choice questions were found. Make sure the questions and options are readable.'
    );
    return;
  }

  try {
    const saveStarted = Date.now();
    await logTelegramEvent(config, batch.id, 'save.start', {
      mode: batch.mode,
      questions: extraction.questions.length,
      cards: extraction.cards.length
    });
    const result = batch.mode === 'deck'
      ? await saveDeckCards(context.env, batch, extraction)
      : await saveQuestionSet(context.env, batch, extraction);
    result.batchId = batch.id;
    await logTelegramEvent(config, batch.id, 'save.done', {
      kind: result.kind,
      resultId: result.id,
      count: result.count,
      ms: Date.now() - saveStarted
    });

    const done = await markBatchDone(config, batch.id, result.kind, result.id, Date.now());
    if (!done) {
      /*
       * A concurrent retry may have finished first. Keep the import when the
       * batch is already done with this exact result; otherwise the batch was
       * cancelled or expired while the write was in flight.
       */
      const fresh = await getBatch(config, batch.id).catch(function () { return null; });
      if (!fresh || fresh.status !== 'done' || fresh.result_id !== result.id) {
        await logTelegramEvent(config, batch.id, 'save.discarded', {
          kind: result.kind,
          resultId: result.id,
          batchStatus: fresh ? fresh.status : 'missing'
        });
        await undoTelegramImport(context.env, {
          result_kind: result.kind,
          result_id: result.id
        }).catch(function () { return null; });
      }
      return;
    }
    await deleteBatchPhotos(config, batch.id).catch(function () { return null; });
    await logTelegramEvent(config, batch.id, 'batch.done', {
      kind: result.kind,
      resultId: result.id,
      count: result.count
    });

    const saved = savedMessage(result, config.origin);
    await sendOrEditStatus(config, done, saved.text, saved.keyboard).catch(function () { return 0; });
  } catch (err) {
    const message = err && err.message ? err.message : 'Could not save this batch to Padanam.';
    await logTelegramEvent(config, batch.id, 'batch.error', {
      stage: 'save',
      error: message
    });
    await failBatchSafely(config, batch, stageError('save', message));
  }
}

async function failBatchSafely(config, batch, error) {
  const failed = await markBatchFailed(
    config,
    batch.id,
    cleanError(error),
    Date.now()
  ).catch(function () { return null; });

  if (!failed) return;
  const failure = failureMessage(batch.id, error);
  await sendOrEditStatus(config, failed, failure.text, failure.keyboard).catch(function () { return 0; });
}

export async function failTelegramTaskBatch(config, batchId, error) {
  const batch = await getBatch(config, batchId).catch(function () { return null; });
  if (!batch) return;
  await logTelegramEvent(config, batchId, 'task.error', {
    status: batch.status,
    error: error
  });
  if (batch.status === 'processing') {
    await failBatchSafely(config, batch, error);
  } else if (batch.status === 'collecting') {
    await releaseBatchPromptLock(config, batchId, cleanError(error), Date.now()).catch(function () { return null; });
  }
}

/* ── Recovery ─────────────────────────────────────────── */
async function recoverTelegramWork(context, config) {
  const now = Date.now();
  await maybeCleanupTelegramData(config, now).catch(function () { return null; });

  const exhausted = await exhaustedProcessingBatches(config, now, 5);
  for (const item of exhausted) {
    const batch = await getBatch(config, item.id).catch(function () { return null; });
    if (batch && batch.status === 'processing') {
      await failBatchSafely(
        config,
        batch,
        item.error || 'The extraction stopped repeatedly. Tap Retry to read these photos again.'
      );
    }
  }

  const interruptedUndos = await staleUndoingBatches(config, now, 5);
  for (const id of interruptedUndos) {
    await restoreBatchDone(
      config,
      id,
      'The undo was interrupted. Send /undo to try again.',
      now
    ).catch(function () { return null; });
  }

  const stale = await staleProcessingBatches(config, now, 5);
  for (const id of stale) {
    await dispatchTelegramTask(context, config, 'run', id);
  }

  const prompts = await duePromptBatches(config, now, 5);
  for (const id of prompts) {
    await dispatchTelegramTask(context, config, 'prompt', id);
  }

  const updates = await staleTelegramUpdates(config, now, 3);
  for (const item of updates) {
    const payload = await claimStaleUpdate(config, item.update_id, now);
    if (!payload) continue;
    try {
      await processTelegramUpdate(context, config, payload);
      await markTelegramUpdate(config, item.update_id, 'done', '', Date.now());
    } catch (err) {
      await releaseTelegramUpdate(
        config,
        item.update_id,
        err && err.message ? err.message : 'The update could not be processed.',
        Date.now()
      ).catch(function () { return null; });
    }
  }
}

function stageError(stage, error) {
  const text = cleanError(error);
  const labels = {
    'telegram.file': 'Could not get the photo from Telegram',
    'telegram.download': 'Could not download the photo from Telegram',
    'ai.extract': 'Could not read this photo with the AI provider',
    'save': 'Could not save this batch to Padanam'
  };
  const label = labels[stage] || '';
  if (!label) return text;
  return label + ': ' + (text || 'Unknown error.');
}

function fallbackTitle(mode) {
  let date = '';
  try {
    date = new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata'
    }).format(new Date());
  } catch (err) {
    date = new Date().toISOString().slice(0, 10);
  }
  return (mode === 'deck' ? 'Scanned deck' : 'Scanned paper') + (date ? ' · ' + date : '');
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}
