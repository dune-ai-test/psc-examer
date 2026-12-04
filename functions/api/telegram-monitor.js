/* =========================================================
   Padanam — Telegram monitor API
   Admin-only read model and safe actions for the Telegram
   importer. It reads the existing bot tables, never photo
   file IDs or bot secrets, and reuses the bot's own retry,
   undo and cancel helpers.
   ========================================================= */

import {
  json,
  neonBatch,
  neonQuery,
  payloadValue,
  readBody,
  requireAdmin,
  rows,
  sameOrigin
} from '../_shared.js';
import { telegramConfig } from '../../telegram/config.js';
import {
  claimBatchUndo,
  cleanText,
  cleanError,
  deleteBatchPhotos,
  ensureTelegramSchema,
  finishBatchUndo,
  getBatch,
  logTelegramEvent,
  markBatchCancelled,
  markBatchFailed,
  photoCount,
  resetBatchForRetry,
  restoreBatchDone
} from '../../telegram/db.js';
import { finalizeExtraction } from '../../telegram/extract.js';
import { undoTelegramImport } from '../../telegram/import.js';
import { dispatchTelegramTask } from '../../telegram/dispatch.js';

const MAX_BODY_BYTES = 32 * 1024;
const BATCH_ID = /^b_[a-z0-9]{6,40}$/;
const PREVIEW_ITEMS = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const STATUSES = [
  'collecting',
  'awaiting_mode',
  'processing',
  'done',
  'failed',
  'cancelled',
  'expired',
  'undoing',
  'undone'
];
const MODES = ['set', 'deck'];

const BATCH_FIELDS = 'b.id, b.status, b.mode, b.title_hint, b.processed_count, ' +
  'b.attempts, b.last_error, b.result_kind, b.result_id, b.result_json, ' +
  'b.chat_id, b.user_id, b.prompt_message_id, b.status_message_id, ' +
  'b.prompt_due_ms, b.lease_until_ms, b.created_ms, b.updated_ms, ' +
  '(SELECT COUNT(*)::int FROM padanam_telegram_photos p WHERE p.batch_id = b.id) AS photo_count';

export async function onRequest(context) {
  const request = context.request;

  if (request.method === 'GET') {
    const guard = await requireAdmin(request, context.env);
    if (guard.error) return json({ error: guard.error }, guard.status);
    return json({
      ok: true,
      admin: {
        username: String(guard.user && guard.user.username ? guard.user.username : ''),
        role: String(guard.user && guard.user.role ? guard.user.role : '')
      }
    });
  }

  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed.' }, 405, { Allow: 'GET, POST' });
  }

  if (!sameOrigin(request)) {
    return json({ error: 'This endpoint only accepts requests from the app.' }, 403);
  }

  const guard = await requireAdmin(request, context.env);
  if (guard.error) return json({ error: guard.error }, guard.status);

  let body;
  try {
    body = await readBody(request, MAX_BODY_BYTES, 'The monitor request');
  } catch (err) {
    return json({ error: err.message || 'Send a JSON request body.' }, 400);
  }

  const config = telegramConfig(context.env, request.url);
  if (!config.database.configured) {
    return json({ error: config.database.error || 'The bot database is not configured.' }, 503);
  }

  const action = String(body.action || 'overview').trim();

  try {
    await ensureTelegramSchema(config);

    if (action === 'overview') {
      return json(await overview(config));
    }
    if (action === 'batches') {
      return json(await listBatches(config, body));
    }
    if (action === 'batch') {
      return json(await batchDetail(config, body));
    }
    if (action === 'events') {
      return json(await listEvents(config, body));
    }
    if (action === 'retry') {
      return await retryBatch(context, config, body);
    }
    if (action === 'undo') {
      return await undoBatch(context.env, config, body);
    }
    if (action === 'cancel') {
      return await cancelBatch(config, body);
    }
  } catch (err) {
    return json({
      error: err && err.message ? err.message : 'The monitor request failed.'
    }, (err && err.status) || 502);
  }

  return json({ error: 'Unknown action. Use overview, batches, batch, events, retry, undo or cancel.' }, 400);
}

/* ── Overview ─────────────────────────────────────────── */
async function overview(config) {
  const now = Date.now();
  const results = await neonBatch(config.database, [
    {
      query: 'SELECT status, COUNT(*)::int AS count ' +
        'FROM padanam_telegram_batches GROUP BY status',
      params: []
    },
    {
      query: 'SELECT mode, COUNT(*)::int AS count ' +
        'FROM padanam_telegram_batches GROUP BY mode',
      params: []
    },
    {
      query: 'SELECT COUNT(*)::int AS total, ' +
        '(COUNT(*) FILTER (WHERE status IN ' +
          '(\'collecting\', \'awaiting_mode\', \'processing\', \'undoing\'))::int AS active, ' +
        '(COUNT(*) FILTER (WHERE status = \'done\'))::int AS saved, ' +
        '(COUNT(*) FILTER (WHERE status = \'failed\'))::int AS failed, ' +
        '(COUNT(*) FILTER (WHERE created_ms >= $1))::int AS new_24h, ' +
        '(COUNT(*) FILTER (WHERE updated_ms >= $1 AND status = \'done\'))::int AS saved_24h, ' +
        '(COUNT(*) FILTER (WHERE updated_ms >= $1 AND status = \'failed\'))::int AS failed_24h ' +
        'FROM padanam_telegram_batches',
      params: [now - DAY_MS]
    },
    {
      query: 'SELECT COUNT(*)::int AS total, ' +
        '(COUNT(*) FILTER (WHERE event_ms >= $1))::int AS recent ' +
        'FROM padanam_telegram_events',
      params: [now - DAY_MS]
    },
    {
      query: 'SELECT last_error, COUNT(*)::int AS count, MAX(updated_ms) AS last_ms ' +
        'FROM padanam_telegram_batches ' +
        'WHERE last_error <> \'\' AND updated_ms >= $1 ' +
        'GROUP BY last_error ORDER BY count DESC, last_ms DESC LIMIT 5',
      params: [now - 30 * DAY_MS]
    },
    {
      query: 'SELECT e.id, e.batch_id, e.event_ms, e.stage, e.detail, ' +
        'b.title_hint, b.status ' +
        'FROM padanam_telegram_events e ' +
        'LEFT JOIN padanam_telegram_batches b ON b.id = e.batch_id ' +
        'ORDER BY e.id DESC LIMIT 12',
      params: []
    },
    {
      query: 'SELECT ' + BATCH_FIELDS + ' FROM padanam_telegram_batches b ' +
        'WHERE b.status = \'failed\' ORDER BY b.updated_ms DESC LIMIT 5',
      params: []
    }
  ]);

  const statuses = {};
  STATUSES.forEach(function (status) { statuses[status] = 0; });
  rows(results[0]).forEach(function (row) {
    const status = String(row.status || 'unknown');
    statuses[status] = Number(row.count) || 0;
  });

  const modes = { set: 0, deck: 0, none: 0 };
  rows(results[1]).forEach(function (row) {
    const mode = String(row.mode || '');
    const key = mode === 'set' || mode === 'deck' ? mode : 'none';
    modes[key] = Number(row.count) || 0;
  });

  const stats = rows(results[2])[0] || {};
  const eventStats = rows(results[3])[0] || {};

  return {
    ok: true,
    overview: {
      totals: {
        total: Number(stats.total) || 0,
        active: Number(stats.active) || 0,
        saved: Number(stats.saved) || 0,
        failed: Number(stats.failed) || 0,
        new24h: Number(stats.new_24h) || 0,
        saved24h: Number(stats.saved_24h) || 0,
        failed24h: Number(stats.failed_24h) || 0,
        events: Number(eventStats.total) || 0,
        events24h: Number(eventStats.recent) || 0
      },
      statuses: statuses,
      modes: modes,
      topErrors: rows(results[4]).map(function (row) {
        return {
          error: cleanError(row.last_error),
          count: Number(row.count) || 0,
          lastMs: Number(row.last_ms) || 0
        };
      }).filter(function (item) { return !!item.error; }),
      recentEvents: rows(results[5]).map(eventFromRow),
      failedBatches: rows(results[6]).map(function (row) {
        return batchSummary(row);
      }).filter(Boolean),
      config: {
        configured: !!config.configured,
        queue: !!config.queue,
        deckDatabase: !!config.deckDatabase.configured,
        maxImages: Number(config.maxImages) || 8,
        errors: Array.isArray(config.errors) ? config.errors.slice(0, 4) : []
      }
    }
  };
}

/* ── Batches ──────────────────────────────────────────── */
async function listBatches(config, body) {
  const filters = parseFilters(body);
  const where = [];
  const params = [];

  if (filters.status !== 'all') {
    params.push(filters.status);
    where.push('b.status = $' + params.length);
  }
  if (filters.mode !== 'all') {
    params.push(filters.mode);
    where.push('b.mode = $' + params.length);
  }
  if (filters.q) {
    params.push('%' + filters.q + '%');
    const at = params.length;
    where.push('(b.id ILIKE $' + at + ' OR b.title_hint ILIKE $' + at + ')');
  }
  if (filters.days > 0) {
    params.push(Date.now() - filters.days * DAY_MS);
    where.push('b.updated_ms >= $' + params.length);
  }

  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const offset = (filters.page - 1) * filters.pageSize;
  const listParams = params.slice();
  listParams.push(filters.pageSize);
  const limitAt = listParams.length;
  listParams.push(offset);
  const offsetAt = listParams.length;

  const results = await neonBatch(config.database, [
    {
      query: 'SELECT COUNT(*)::int AS total FROM padanam_telegram_batches b' + whereSql,
      params: params
    },
    {
      query: 'SELECT ' + BATCH_FIELDS + ' FROM padanam_telegram_batches b' + whereSql +
        ' ORDER BY b.updated_ms DESC LIMIT $' + limitAt + ' OFFSET $' + offsetAt,
      params: listParams
    }
  ]);

  const total = Number(rows(results[0])[0] && rows(results[0])[0].total) || 0;
  const pages = Math.max(1, Math.ceil(total / filters.pageSize));

  return {
    ok: true,
    batches: rows(results[1]).map(function (row) {
      return batchSummary(row);
    }).filter(Boolean),
    total: total,
    page: filters.page,
    pageSize: filters.pageSize,
    pages: pages,
    filters: {
      status: filters.status,
      mode: filters.mode,
      days: filters.days,
      q: filters.q
    }
  };
}

function parseFilters(body) {
  const status = String(body && body.status ? body.status : 'all');
  const mode = String(body && body.mode ? body.mode : 'all');
  let days = parseInt(body && body.days, 10);
  if (!Number.isFinite(days) || days < 0) days = 0;
  if (days > 365) days = 365;
  let page = parseInt(body && body.page, 10);
  if (!Number.isFinite(page) || page < 1) page = 1;
  if (page > 10000) page = 10000;
  let pageSize = parseInt(body && body.pageSize, 10);
  if (!Number.isFinite(pageSize) || pageSize < 5) pageSize = 20;
  if (pageSize > 50) pageSize = 50;

  return {
    status: STATUSES.indexOf(status) >= 0 ? status : 'all',
    mode: MODES.indexOf(mode) >= 0 ? mode : 'all',
    days: days,
    q: cleanText(body && body.q, 80),
    page: page,
    pageSize: pageSize
  };
}

async function batchDetail(config, body) {
  const batchId = readBatchId(body);
  const results = await neonBatch(config.database, [
    {
      query: 'SELECT ' + BATCH_FIELDS + ' FROM padanam_telegram_batches b WHERE b.id = $1',
      params: [batchId]
    },
    {
      query: 'SELECT message_id, width, height, mime_type, file_name, created_ms ' +
        'FROM padanam_telegram_photos WHERE batch_id = $1 ' +
        'ORDER BY message_id ASC LIMIT 50',
      params: [batchId]
    },
    {
      query: 'SELECT * FROM (' +
        'SELECT e.id, e.batch_id, e.event_ms, e.stage, e.detail, b.title_hint, b.status ' +
        'FROM padanam_telegram_events e ' +
        'LEFT JOIN padanam_telegram_batches b ON b.id = e.batch_id ' +
        'WHERE e.batch_id = $1 ORDER BY e.id DESC LIMIT 100' +
        ') recent ORDER BY recent.id ASC',
      params: [batchId]
    }
  ]);

  const row = rows(results[0])[0];
  if (!row) throw httpError('That batch no longer exists.', 404);

  const extraction = extractBatch(row);
  const summary = batchSummary(row, extraction);
  summary.chatId = Number(row.chat_id) || 0;
  summary.userId = Number(row.user_id) || 0;
  summary.promptMessageId = Number(row.prompt_message_id) || 0;
  summary.statusMessageId = Number(row.status_message_id) || 0;
  summary.promptDueMs = Number(row.prompt_due_ms) || 0;
  summary.leaseUntilMs = Number(row.lease_until_ms) || 0;
  summary.questions = extraction.questions.slice(0, PREVIEW_ITEMS);
  summary.cards = extraction.cards.slice(0, PREVIEW_ITEMS);
  summary.previewTruncated = extraction.questions.length > PREVIEW_ITEMS ||
    extraction.cards.length > PREVIEW_ITEMS;
  summary.canRetry = summary.status === 'failed' && summary.photoCount > 0;
  summary.canUndo = summary.status === 'done' && !!summary.resultKind && !!summary.resultId;
  summary.canCancel = ['collecting', 'awaiting_mode', 'processing', 'failed'].indexOf(summary.status) >= 0;

  return {
    ok: true,
    batch: summary,
    photos: rows(results[1]).map(function (photo) {
      return {
        messageId: Number(photo.message_id) || 0,
        width: Number(photo.width) || 0,
        height: Number(photo.height) || 0,
        mimeType: String(photo.mime_type || ''),
        fileName: String(photo.file_name || ''),
        createdMs: Number(photo.created_ms) || 0
      };
    }),
    events: rows(results[2]).map(eventFromRow)
  };
}

/* ── Event log ────────────────────────────────────────── */
async function listEvents(config, body) {
  const where = [];
  const params = [];
  const batchId = body && body.batchId ? String(body.batchId) : '';
  if (batchId) {
    if (!BATCH_ID.test(batchId)) throw httpError('Choose a valid batch.', 400);
    params.push(batchId);
    where.push('e.batch_id = $' + params.length);
  }

  const stage = cleanText(body && body.stage, 80);
  if (stage) {
    params.push(stage);
    where.push('e.stage = $' + params.length);
  }

  const q = cleanText(body && body.q, 80);
  if (q) {
    params.push('%' + q + '%');
    const at = params.length;
    where.push('(e.stage ILIKE $' + at + ' OR e.batch_id ILIKE $' + at + ' OR e.detail::text ILIKE $' + at + ')');
  }

  let days = parseInt(body && body.days, 10);
  if (!Number.isFinite(days) || days < 0) days = 0;
  if (days > 365) days = 365;
  if (days > 0) {
    params.push(Date.now() - days * DAY_MS);
    where.push('e.event_ms >= $' + params.length);
  }

  let page = parseInt(body && body.page, 10);
  if (!Number.isFinite(page) || page < 1) page = 1;
  let pageSize = parseInt(body && body.pageSize, 10);
  if (!Number.isFinite(pageSize) || pageSize < 5) pageSize = 30;
  if (pageSize > 100) pageSize = 100;

  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const offset = (page - 1) * pageSize;
  const listParams = params.slice();
  listParams.push(pageSize);
  const limitAt = listParams.length;
  listParams.push(offset);
  const offsetAt = listParams.length;

  const results = await neonBatch(config.database, [
    {
      query: 'SELECT COUNT(*)::int AS total FROM padanam_telegram_events e' + whereSql,
      params: params
    },
    {
      query: 'SELECT e.id, e.batch_id, e.event_ms, e.stage, e.detail, ' +
        'b.title_hint, b.status ' +
        'FROM padanam_telegram_events e ' +
        'LEFT JOIN padanam_telegram_batches b ON b.id = e.batch_id' + whereSql +
        ' ORDER BY e.id DESC LIMIT $' + limitAt + ' OFFSET $' + offsetAt,
      params: listParams
    }
  ]);

  const total = Number(rows(results[0])[0] && rows(results[0])[0].total) || 0;

  return {
    ok: true,
    events: rows(results[1]).map(eventFromRow),
    total: total,
    page: page,
    pageSize: pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize))
  };
}

/* ── Safe actions ─────────────────────────────────────── */
async function retryBatch(context, config, body) {
  const batchId = readBatchId(body);
  const batch = await getBatch(config, batchId);
  if (!batch) throw httpError('That batch no longer exists.', 404);
  if (batch.status !== 'failed') {
    throw httpError('Only a failed batch can be retried.', 409);
  }
  if (!config.configured) {
    throw httpError('The Telegram bot is not configured. ' + config.errors.join(' '), 409);
  }

  const count = await photoCount(config, batchId);
  if (!count) {
    throw httpError('The photos for this batch are no longer available. Send them to Telegram again.', 409);
  }

  const retried = await resetBatchForRetry(config, batchId, Date.now());
  if (!retried) throw httpError('This batch can no longer be retried.', 409);

  await logTelegramEvent(config, batchId, 'batch.retry', { photos: count, by: 'monitor' });
  /*
   * dispatchTelegramTask falls back to a self-request on the current URL.
   * This handler lives at /api/telegram-monitor, but the task endpoint is
   * /api/telegram, so give the dispatcher the right base request.
   */
  const taskContext = {
    env: context.env,
    request: { url: new URL('/api/telegram', context.request.url).toString() }
  };
  const dispatched = await dispatchTelegramTask(taskContext, config, 'run', batchId);
  if (!dispatched) {
    await markBatchFailed(config, batchId, 'Could not start the extraction task.', Date.now());
    throw httpError('The extraction task could not be started. Check the bot configuration and try again.', 502);
  }

  return json({
    ok: true,
    dispatched: true,
    batch: await loadBatchSummary(config, batchId)
  });
}

async function undoBatch(env, config, body) {
  const batchId = readBatchId(body);
  const batch = await getBatch(config, batchId);
  if (!batch) throw httpError('That batch no longer exists.', 404);
  if (batch.status !== 'done' || !batch.result_kind || !batch.result_id) {
    throw httpError('This batch has no saved import to undo.', 409);
  }

  const claimed = await claimBatchUndo(config, batchId, Date.now());
  if (!claimed) throw httpError('This import cannot be undone right now. Try again in a minute.', 409);

  await logTelegramEvent(config, batchId, 'undo.start', {
    kind: claimed.result_kind,
    by: 'monitor'
  });

  try {
    const result = await undoTelegramImport(env, claimed);
    await finishBatchUndo(config, batchId, Date.now());
    await deleteBatchPhotos(config, batchId).catch(function () { return null; });
    await logTelegramEvent(config, batchId, 'undo.done', {
      kind: result.kind,
      deleted: result.deleted,
      by: 'monitor'
    });
    return json({
      ok: true,
      undo: result,
      batch: await loadBatchSummary(config, batchId)
    });
  } catch (err) {
    const message = cleanError(err && err.message ? err.message : 'The import could not be removed.');
    await logTelegramEvent(config, batchId, 'undo.error', { error: message, by: 'monitor' });
    await restoreBatchDone(config, batchId, message, Date.now()).catch(function () { return null; });
    throw httpError(message, 502);
  }
}

async function cancelBatch(config, body) {
  const batchId = readBatchId(body);
  const cancelled = await markBatchCancelled(config, batchId, Date.now());
  if (!cancelled) {
    throw httpError('Only a collecting, reading or failed batch can be cancelled.', 409);
  }

  await deleteBatchPhotos(config, batchId).catch(function () { return null; });
  await logTelegramEvent(config, batchId, 'batch.cancelled', { by: 'monitor' });

  return json({
    ok: true,
    batch: await loadBatchSummary(config, batchId)
  });
}

/* ── Shared shaping ───────────────────────────────────── */
async function loadBatchSummary(config, batchId) {
  const result = await neonQuery(
    config.database,
    'SELECT ' + BATCH_FIELDS + ' FROM padanam_telegram_batches b WHERE b.id = $1',
    [batchId]
  );
  return batchSummary(rows(result)[0]);
}

function batchSummary(row, extraction) {
  if (!row) return null;
  const mode = String(row.mode || '');
  const output = extraction || extractBatch(row);
  const questions = Array.isArray(output.questions) ? output.questions : [];
  const cards = Array.isArray(output.cards) ? output.cards : [];

  return {
    id: String(row.id || ''),
    status: String(row.status || ''),
    mode: mode,
    title: String(output.title || row.title_hint || 'Untitled batch'),
    titleHint: String(row.title_hint || ''),
    subject: String(output.subject || ''),
    mainTopic: String(output.mainTopic || ''),
    subTopic: String(output.subTopic || ''),
    photoCount: Number(row.photo_count) || 0,
    processedCount: Number(row.processed_count) || 0,
    attempts: Number(row.attempts) || 0,
    questionCount: questions.length,
    cardCount: cards.length,
    itemCount: mode === 'deck' ? cards.length : questions.length,
    lastError: cleanError(row.last_error),
    resultKind: String(row.result_kind || ''),
    resultId: String(row.result_id || ''),
    createdMs: Number(row.created_ms) || 0,
    updatedMs: Number(row.updated_ms) || 0
  };
}

function extractBatch(row) {
  const mode = String(row.mode || '');
  const fallback = mode === 'deck' ? 'Scanned deck' : 'Scanned paper';
  try {
    return finalizeExtraction(
      payloadValue(row.result_json),
      mode,
      String(row.title_hint || ''),
      fallback
    );
  } catch (err) {
    return {
      mode: mode,
      title: String(row.title_hint || fallback),
      subject: 'General Knowledge',
      mainTopic: '',
      subTopic: '',
      questions: [],
      cards: []
    };
  }
}

function eventFromRow(row) {
  return {
    id: Number(row.id) || 0,
    batchId: String(row.batch_id || ''),
    eventMs: Number(row.event_ms) || 0,
    stage: cleanText(row.stage, 80),
    detail: safeDetail(row.detail),
    titleHint: cleanText(row.title_hint, 160),
    batchStatus: String(row.status || '')
  };
}

function safeDetail(value) {
  const data = payloadValue(value);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out = {};
  Object.keys(data).slice(0, 20).forEach(function (key) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(key)) return;
    if (/file_?id|file_?unique_?id|token|secret|connection/i.test(key)) return;
    const item = data[key];
    if (item === null || typeof item === 'boolean') {
      out[key] = item;
    } else if (typeof item === 'number') {
      out[key] = Number.isFinite(item) ? item : 0;
    } else if (typeof item === 'string') {
      out[key] = cleanError(item).slice(0, 300);
    }
  });
  return out;
}

function readBatchId(body) {
  const batchId = String(body && body.batchId ? body.batchId : '').trim();
  if (!BATCH_ID.test(batchId)) throw httpError('Choose a valid batch.', 400);
  return batchId;
}

function httpError(message, status) {
  const err = new Error(message);
  err.status = status || 400;
  return err;
}
