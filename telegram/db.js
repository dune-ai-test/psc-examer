/* =========================================================
   Padanam — durable state for the Telegram importer
   Cloudflare Pages Functions have no Queue/Cron in this
   setup, so updates, photo batches and processing leases live
   in Neon. Every write is idempotent so Telegram retries and
   crashed background steps cannot create duplicate sets.
   ========================================================= */

import { neonBatch, neonQuery, payloadValue, rows } from '../functions/_shared.js';

const BATCH_TTL_MS = 10 * 60 * 1000;
const PROMPT_DEBOUNCE_MS = 3500;
const UPDATE_LEASE_MS = 45000;
const BATCH_LEASE_MS = 50000;
const MAX_TASK_ATTEMPTS = 5;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

let schemaReady = null;
let lastCleanupMs = 0;

export async function ensureTelegramSchema(config) {
  if (schemaReady) return schemaReady;
  schemaReady = neonBatch(config.database, [
    {
      query: 'CREATE TABLE IF NOT EXISTS padanam_telegram_updates (' +
        'update_id BIGINT PRIMARY KEY, received_ms BIGINT NOT NULL, ' +
        'status TEXT NOT NULL DEFAULT \'pending\', attempts INTEGER NOT NULL DEFAULT 0, ' +
        'lease_until_ms BIGINT NOT NULL DEFAULT 0, payload JSONB NOT NULL, ' +
        'processed_ms BIGINT NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT \'\')'
    },
    {
      query: 'CREATE INDEX IF NOT EXISTS padanam_telegram_updates_status_idx ' +
        'ON padanam_telegram_updates (status, received_ms)'
    },
    {
      query: 'CREATE TABLE IF NOT EXISTS padanam_telegram_batches (' +
        'id TEXT PRIMARY KEY, chat_id BIGINT NOT NULL, user_id BIGINT NOT NULL, ' +
        'status TEXT NOT NULL DEFAULT \'collecting\', mode TEXT NOT NULL DEFAULT \'\', ' +
        'title_hint TEXT NOT NULL DEFAULT \'\', prompt_due_ms BIGINT NOT NULL DEFAULT 0, ' +
        'prompt_message_id BIGINT NOT NULL DEFAULT 0, status_message_id BIGINT NOT NULL DEFAULT 0, ' +
        'prompt_lock_ms BIGINT NOT NULL DEFAULT 0, lease_until_ms BIGINT NOT NULL DEFAULT 0, ' +
        'processed_count INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, ' +
        'last_error TEXT NOT NULL DEFAULT \'\', result_kind TEXT NOT NULL DEFAULT \'\', ' +
        'result_id TEXT NOT NULL DEFAULT \'\', result_json JSONB NOT NULL DEFAULT \'{}\'::jsonb, ' +
        'created_ms BIGINT NOT NULL, updated_ms BIGINT NOT NULL)'
    },
    {
      query: 'CREATE UNIQUE INDEX IF NOT EXISTS padanam_telegram_open_batch_idx ' +
        'ON padanam_telegram_batches (chat_id, user_id) ' +
        'WHERE status IN (\'collecting\', \'awaiting_mode\')'
    },
    {
      query: 'CREATE INDEX IF NOT EXISTS padanam_telegram_batches_status_idx ' +
        'ON padanam_telegram_batches (status, updated_ms)'
    },
    {
      query: 'CREATE TABLE IF NOT EXISTS padanam_telegram_photos (' +
        'batch_id TEXT NOT NULL, message_id BIGINT NOT NULL, file_id TEXT NOT NULL, ' +
        'file_unique_id TEXT NOT NULL, width INTEGER NOT NULL DEFAULT 0, ' +
        'height INTEGER NOT NULL DEFAULT 0, mime_type TEXT NOT NULL DEFAULT \'image/jpeg\', ' +
        'file_name TEXT NOT NULL DEFAULT \'\', created_ms BIGINT NOT NULL, ' +
        'PRIMARY KEY (batch_id, message_id))'
    },
    {
      query: 'CREATE UNIQUE INDEX IF NOT EXISTS padanam_telegram_photos_file_idx ' +
        'ON padanam_telegram_photos (batch_id, file_unique_id)'
    },
    {
      query: 'CREATE INDEX IF NOT EXISTS padanam_telegram_photos_order_idx ' +
        'ON padanam_telegram_photos (batch_id, message_id)'
    },
    {
      query: 'CREATE TABLE IF NOT EXISTS padanam_telegram_events (' +
        'id BIGSERIAL PRIMARY KEY, batch_id TEXT NOT NULL DEFAULT \'\', ' +
        'event_ms BIGINT NOT NULL, stage TEXT NOT NULL, ' +
        'detail JSONB NOT NULL DEFAULT \'{}\'::jsonb)'
    },
    {
      query: 'CREATE INDEX IF NOT EXISTS padanam_telegram_events_batch_idx ' +
        'ON padanam_telegram_events (batch_id, id DESC)'
    },
    {
      query: 'CREATE INDEX IF NOT EXISTS padanam_telegram_events_time_idx ' +
        'ON padanam_telegram_events (event_ms)'
    }
  ]).catch(function (err) {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

/* ── Webhook updates ──────────────────────────────────── */
export async function claimTelegramUpdate(config, update, now) {
  const lease = now + UPDATE_LEASE_MS;
  const inserted = await neonQuery(
    config.database,
    'INSERT INTO padanam_telegram_updates ' +
      '(update_id, received_ms, status, attempts, lease_until_ms, payload) ' +
      'VALUES ($1, $2, \'processing\', 1, $3, $4::jsonb) ' +
      'ON CONFLICT (update_id) DO NOTHING RETURNING update_id',
    [update.update_id, now, lease, JSON.stringify(update)]
  );
  if (rows(inserted).length) return true;

  const claimed = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_updates SET status = \'processing\', ' +
      'attempts = attempts + 1, lease_until_ms = $2 ' +
      'WHERE update_id = $1 AND attempts < 3 AND (status = \'pending\' OR ' +
      '(status = \'processing\' AND lease_until_ms < $3)) RETURNING update_id',
    [update.update_id, lease, now]
  );
  return rows(claimed).length > 0;
}

export async function markTelegramUpdate(config, updateId, status, error, now) {
  await neonQuery(
    config.database,
    'UPDATE padanam_telegram_updates SET status = $2, processed_ms = $3, ' +
      'error = $4, lease_until_ms = 0 WHERE update_id = $1',
    [updateId, status, now, cleanError(error)]
  );
}

export async function releaseTelegramUpdate(config, updateId, error, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_updates SET ' +
      'status = CASE WHEN attempts >= 3 THEN \'failed\' ELSE \'pending\' END, ' +
      'lease_until_ms = 0, error = $2, ' +
      'processed_ms = CASE WHEN attempts >= 3 THEN $3 ELSE processed_ms END ' +
      'WHERE update_id = $1 RETURNING status',
    [updateId, cleanError(error), now]
  );
  return rows(result)[0] ? String(rows(result)[0].status || '') : '';
}

export async function staleTelegramUpdates(config, now, limit) {
  const result = await neonQuery(
    config.database,
    'SELECT update_id, payload FROM padanam_telegram_updates ' +
      'WHERE attempts < 3 AND (status = \'pending\' OR ' +
      '(status = \'processing\' AND lease_until_ms < $1)) ' +
      'AND received_ms < $2 ORDER BY update_id ASC LIMIT $3',
    [now, now - 30000, limit || 3]
  );
  return rows(result).map(function (row) {
    return {
      update_id: Number(row.update_id),
      payload: payloadValue(row.payload)
    };
  }).filter(function (item) {
    return item.update_id && item.payload;
  });
}

export async function claimStaleUpdate(config, updateId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_updates SET status = \'processing\', ' +
      'attempts = attempts + 1, lease_until_ms = $2 ' +
      'WHERE update_id = $1 AND attempts < 3 AND (status = \'pending\' OR ' +
      '(status = \'processing\' AND lease_until_ms < $3)) RETURNING payload',
    [updateId, now + UPDATE_LEASE_MS, now]
  );
  return payloadValue(rows(result)[0] && rows(result)[0].payload);
}

/* ── Batches ──────────────────────────────────────────── */
export async function openBatchForPhoto(config, chatId, userId, now) {
  await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'expired\', updated_ms = $3 ' +
      'WHERE chat_id = $1 AND user_id = $2 ' +
      'AND status IN (\'collecting\', \'awaiting_mode\') AND updated_ms < $4',
    [chatId, userId, now, now - BATCH_TTL_MS]
  );

  const id = 'b_' + randomHex(10);
  const inserted = await neonQuery(
    config.database,
    'INSERT INTO padanam_telegram_batches ' +
      '(id, chat_id, user_id, status, prompt_due_ms, created_ms, updated_ms) ' +
      'VALUES ($1, $2, $3, \'collecting\', $4, $5, $5) ' +
      'ON CONFLICT DO NOTHING RETURNING *',
    [id, chatId, userId, now + PROMPT_DEBOUNCE_MS, now]
  );
  if (rows(inserted).length) return batchFromRow(rows(inserted)[0]);

  const existing = await neonQuery(
    config.database,
    'SELECT * FROM padanam_telegram_batches WHERE chat_id = $1 AND user_id = $2 ' +
      'AND status IN (\'collecting\', \'awaiting_mode\') ORDER BY updated_ms DESC LIMIT 1',
    [chatId, userId]
  );
  return batchFromRow(rows(existing)[0]);
}

export async function addBatchPhoto(config, batchId, photo, caption, now) {
  const inserted = await neonQuery(
    config.database,
    'INSERT INTO padanam_telegram_photos ' +
      '(batch_id, message_id, file_id, file_unique_id, width, height, mime_type, file_name, created_ms) ' +
      'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ' +
      'ON CONFLICT DO NOTHING RETURNING message_id',
    [
      batchId,
      photo.messageId,
      photo.fileId,
      photo.fileUniqueId,
      photo.width || 0,
      photo.height || 0,
      photo.mimeType || 'image/jpeg',
      photo.fileName || '',
      now
    ]
  );

  const counted = await neonQuery(
    config.database,
    'SELECT COUNT(*)::int AS count FROM padanam_telegram_photos WHERE batch_id = $1',
    [batchId]
  );
  const updated = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET prompt_due_ms = $2, updated_ms = $3, ' +
      'title_hint = CASE WHEN title_hint = \'\' AND $4 <> \'\' THEN $4 ELSE title_hint END ' +
      'WHERE id = $1 RETURNING *',
    [batchId, now + PROMPT_DEBOUNCE_MS, now, cleanText(caption, 160)]
  );

  return {
    added: rows(inserted).length > 0,
    count: Number(rows(counted)[0] && rows(counted)[0].count) || 0,
    batch: batchFromRow(rows(updated)[0])
  };
}

export async function photoCount(config, batchId) {
  const result = await neonQuery(
    config.database,
    'SELECT COUNT(*)::int AS count FROM padanam_telegram_photos WHERE batch_id = $1',
    [batchId]
  );
  return Number(rows(result)[0] && rows(result)[0].count) || 0;
}

export async function nextBatchPhoto(config, batchId, offset) {
  const result = await neonQuery(
    config.database,
    'SELECT message_id, file_id, file_unique_id, width, height, mime_type, file_name ' +
      'FROM padanam_telegram_photos WHERE batch_id = $1 ' +
      'ORDER BY message_id ASC LIMIT 1 OFFSET $2',
    [batchId, Math.max(0, Number(offset) || 0)]
  );
  const row = rows(result)[0];
  if (!row) return null;
  return {
    messageId: Number(row.message_id),
    fileId: String(row.file_id || ''),
    fileUniqueId: String(row.file_unique_id || ''),
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    mimeType: String(row.mime_type || 'image/jpeg'),
    fileName: String(row.file_name || '')
  };
}

export async function getBatch(config, batchId) {
  const result = await neonQuery(
    config.database,
    'SELECT * FROM padanam_telegram_batches WHERE id = $1 LIMIT 1',
    [batchId]
  );
  return batchFromRow(rows(result)[0]);
}

export async function latestActiveBatch(config, chatId, userId) {
  return latestBatch(config, chatId, userId,
    'status IN (\'collecting\', \'awaiting_mode\', \'processing\')');
}

export async function latestAnyBatch(config, chatId, userId) {
  return latestBatch(config, chatId, userId, '1 = 1');
}

export async function latestFailedBatch(config, chatId, userId) {
  return latestBatch(config, chatId, userId, 'status = \'failed\'');
}

export async function latestDoneBatch(config, chatId, userId) {
  return latestBatch(config, chatId, userId, 'status IN (\'done\', \'undoing\')');
}

async function latestBatch(config, chatId, userId, condition) {
  const result = await neonQuery(
    config.database,
    'SELECT * FROM padanam_telegram_batches WHERE chat_id = $1 AND user_id = $2 ' +
      'AND ' + condition + ' ORDER BY updated_ms DESC LIMIT 1',
    [chatId, userId]
  );
  return batchFromRow(rows(result)[0]);
}

export async function lockBatchPrompt(config, batchId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET prompt_lock_ms = $2, updated_ms = $3 ' +
      'WHERE id = $1 AND status IN (\'collecting\', \'awaiting_mode\') ' +
      'AND prompt_lock_ms < $4 RETURNING *',
    [batchId, now + 15000, now, now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function saveBatchPromptMessage(config, batchId, messageId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET prompt_message_id = $2, ' +
      'status = \'awaiting_mode\', prompt_lock_ms = 0, last_error = \'\', updated_ms = $3 ' +
      'WHERE id = $1 AND status IN (\'collecting\', \'awaiting_mode\') RETURNING *',
    [batchId, messageId, now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function releaseBatchPromptLock(config, batchId, error, now) {
  await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET prompt_lock_ms = 0, last_error = $2, ' +
      'prompt_due_ms = CASE WHEN prompt_due_ms > $3 THEN $3 ELSE prompt_due_ms END, ' +
      'updated_ms = $3 WHERE id = $1',
    [batchId, cleanError(error), now]
  );
}

export async function setBatchStatusMessage(config, batchId, messageId, now) {
  await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status_message_id = $2, updated_ms = $3 WHERE id = $1',
    [batchId, messageId, now]
  );
}

export async function claimBatchMode(config, batchId, mode, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'processing\', mode = $2, ' +
      'processed_count = 0, attempts = 0, lease_until_ms = 0, prompt_lock_ms = 0, ' +
      'last_error = \'\', result_kind = \'\', result_id = \'\', result_json = \'{}\'::jsonb, ' +
      'updated_ms = $3 WHERE id = $1 AND status = \'awaiting_mode\' AND updated_ms > $4 ' +
      'RETURNING *',
    [batchId, mode, now, now - BATCH_TTL_MS]
  );
  return batchFromRow(rows(result)[0]);
}

export async function claimBatchRun(config, batchId, now) {
  const leaseMs = Number(config && config.batchLeaseMs) > 0
    ? Number(config.batchLeaseMs)
    : BATCH_LEASE_MS;
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET lease_until_ms = $2, ' +
      'attempts = attempts + 1, updated_ms = $3 ' +
      'WHERE id = $1 AND status = \'processing\' AND attempts < ' + MAX_TASK_ATTEMPTS +
      ' AND lease_until_ms < $4 RETURNING *',
    [batchId, now + leaseMs, now, now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function saveBatchStep(config, batchId, processedCount, resultJson, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET processed_count = $2, ' +
      'result_json = $3::jsonb, lease_until_ms = 0, attempts = 0, last_error = \'\', ' +
      'updated_ms = $4 WHERE id = $1 AND status = \'processing\' RETURNING *',
    [batchId, processedCount, JSON.stringify(resultJson || {}), now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function markBatchFailed(config, batchId, error, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'failed\', lease_until_ms = 0, ' +
      'attempts = attempts + 1, last_error = $2, updated_ms = $3 ' +
      'WHERE id = $1 AND status IN (\'processing\', \'failed\') RETURNING *',
    [batchId, cleanError(error), now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function resetBatchForRetry(config, batchId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'processing\', ' +
      'processed_count = 0, result_json = \'{}\'::jsonb, lease_until_ms = 0, ' +
      'attempts = 0, last_error = \'\', updated_ms = $2 ' +
      'WHERE id = $1 AND status = \'failed\' RETURNING *',
    [batchId, now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function markBatchDone(config, batchId, kind, resultId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'done\', result_kind = $2, ' +
      'result_id = $3, lease_until_ms = 0, updated_ms = $4 ' +
      'WHERE id = $1 AND status = \'processing\' RETURNING *',
    [batchId, kind, resultId, now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function markBatchCancelled(config, batchId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'cancelled\', ' +
      'lease_until_ms = 0, prompt_lock_ms = 0, updated_ms = $2 ' +
      'WHERE id = $1 AND status IN ' +
      '(\'collecting\', \'awaiting_mode\', \'processing\', \'failed\') RETURNING *',
    [batchId, now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function expireBatch(config, batchId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'expired\', ' +
      'lease_until_ms = 0, prompt_lock_ms = 0, result_json = \'{}\'::jsonb, ' +
      'updated_ms = $2 WHERE id = $1 AND status IN ' +
      '(\'collecting\', \'awaiting_mode\', \'processing\', \'failed\') RETURNING *',
    [batchId, now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function claimBatchUndo(config, batchId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'undoing\', updated_ms = $2 ' +
      'WHERE id = $1 AND (status = \'done\' OR ' +
      '(status = \'undoing\' AND updated_ms < $3)) RETURNING *',
    [batchId, now, now - 60000]
  );
  return batchFromRow(rows(result)[0]);
}

export async function finishBatchUndo(config, batchId, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'undone\', ' +
      'lease_until_ms = 0, updated_ms = $2 WHERE id = $1 RETURNING *',
    [batchId, now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function restoreBatchDone(config, batchId, error, now) {
  const result = await neonQuery(
    config.database,
    'UPDATE padanam_telegram_batches SET status = \'done\', last_error = $2, ' +
      'updated_ms = $3 WHERE id = $1 AND status = \'undoing\' RETURNING *',
    [batchId, cleanError(error), now]
  );
  return batchFromRow(rows(result)[0]);
}

export async function deleteBatchPhotos(config, batchId) {
  await neonQuery(
    config.database,
    'DELETE FROM padanam_telegram_photos WHERE batch_id = $1',
    [batchId]
  );
}

/* ── Diagnostics ──────────────────────────────────────── */
export async function logTelegramEvent(config, batchId, stage, detail) {
  const safeStage = cleanText(stage, 80) || 'event';
  const safeDetail = safeEventDetail(detail);
  const id = cleanText(batchId, 80);

  try {
    console.log(JSON.stringify({
      event: 'padanam-telegram',
      batchId: id,
      stage: safeStage,
      detail: safeDetail
    }));
  } catch (err) {
    /* Logging to the console is best effort. */
  }

  try {
    await neonQuery(
      config.database,
      'INSERT INTO padanam_telegram_events (batch_id, event_ms, stage, detail) ' +
        'VALUES ($1, $2, $3, $4::jsonb)',
      [id, Date.now(), safeStage, JSON.stringify(safeDetail)]
    );
  } catch (err) {
    /* Diagnostics must never fail the import. */
  }
}

export async function getTelegramEvents(config, batchId, limit) {
  const result = await neonQuery(
    config.database,
    'SELECT event_ms, stage, detail FROM padanam_telegram_events ' +
      'WHERE batch_id = $1 ORDER BY id DESC LIMIT $2',
    [batchId, Math.max(1, Math.min(Number(limit) || 20, 40))]
  );
  return rows(result).map(function (row) {
    return {
      event_ms: Number(row.event_ms) || 0,
      stage: String(row.stage || ''),
      detail: payloadValue(row.detail) || {}
    };
  }).reverse();
}

function safeEventDetail(detail) {
  const out = {};
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return out;

  Object.keys(detail).slice(0, 25).forEach(function (key) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(key)) return;
    const value = detail[key];
    if (value === null || typeof value === 'boolean') {
      out[key] = value;
    } else if (typeof value === 'number') {
      out[key] = Number.isFinite(value) ? value : 0;
    } else if (typeof value === 'string') {
      out[key] = cleanError(value).slice(0, 500);
    }
  });
  return out;
}

/* ── Recovery ─────────────────────────────────────────── */
export async function staleProcessingBatches(config, now, limit) {
  const result = await neonQuery(
    config.database,
    'SELECT id FROM padanam_telegram_batches WHERE status = \'processing\' ' +
      'AND attempts < ' + MAX_TASK_ATTEMPTS +
      ' AND lease_until_ms < $1 AND updated_ms < $2 ORDER BY updated_ms ASC LIMIT $3',
    [now, now - 10000, limit || 5]
  );
  return rows(result).map(function (row) { return String(row.id || ''); }).filter(Boolean);
}

export async function exhaustedProcessingBatches(config, now, limit) {
  const result = await neonQuery(
    config.database,
    'SELECT id, last_error FROM padanam_telegram_batches WHERE status = \'processing\' ' +
      'AND attempts >= ' + MAX_TASK_ATTEMPTS +
      ' AND lease_until_ms < $1 ORDER BY updated_ms ASC LIMIT $2',
    [now, limit || 5]
  );
  return rows(result).map(function (row) {
    return {
      id: String(row.id || ''),
      error: String(row.last_error || '')
    };
  }).filter(function (item) { return item.id; });
}

export async function staleUndoingBatches(config, now, limit) {
  const result = await neonQuery(
    config.database,
    'SELECT id FROM padanam_telegram_batches WHERE status = \'undoing\' ' +
      'AND updated_ms < $1 ORDER BY updated_ms ASC LIMIT $2',
    [now - 60000, limit || 5]
  );
  return rows(result).map(function (row) { return String(row.id || ''); }).filter(Boolean);
}

export async function duePromptBatches(config, now, limit) {
  const result = await neonQuery(
    config.database,
    'SELECT id FROM padanam_telegram_batches WHERE status = \'collecting\' ' +
      'AND prompt_due_ms > 0 AND prompt_due_ms <= $1 AND prompt_lock_ms < $1 ' +
      'AND updated_ms > $2 ORDER BY updated_ms ASC LIMIT $3',
    [now, now - BATCH_TTL_MS, limit || 5]
  );
  return rows(result).map(function (row) { return String(row.id || ''); }).filter(Boolean);
}

export async function maybeCleanupTelegramData(config, now) {
  if (now - lastCleanupMs < CLEANUP_INTERVAL_MS) return;
  lastCleanupMs = now;
  await cleanupTelegramData(config, now).catch(function () {
    lastCleanupMs = 0;
  });
}

async function cleanupTelegramData(config, now) {
  await neonBatch(config.database, [
    {
      query: 'DELETE FROM padanam_telegram_updates WHERE received_ms < $1 ' +
        'AND status IN (\'done\', \'failed\')',
      params: [now - 7 * 24 * 60 * 60 * 1000]
    },
    {
      query: 'DELETE FROM padanam_telegram_photos p USING padanam_telegram_batches b ' +
        'WHERE p.batch_id = b.id AND b.updated_ms < $1 ' +
        'AND b.status IN (\'done\', \'undone\', \'cancelled\', \'expired\')',
      params: [now - 24 * 60 * 60 * 1000]
    },
    {
      query: 'UPDATE padanam_telegram_batches SET result_json = \'{}\'::jsonb ' +
        'WHERE updated_ms < $1 AND status IN (\'done\', \'undone\', \'cancelled\', \'expired\')',
      params: [now - 24 * 60 * 60 * 1000]
    },
    {
      query: 'UPDATE padanam_telegram_batches SET status = \'expired\', ' +
        'result_json = \'{}\'::jsonb, updated_ms = $1 ' +
        'WHERE status = \'failed\' AND updated_ms < $2',
      params: [now, now - 24 * 60 * 60 * 1000]
    },
    {
      query: 'DELETE FROM padanam_telegram_events WHERE event_ms < $1',
      params: [now - 7 * 24 * 60 * 60 * 1000]
    }
  ]);
}

/* ── Helpers ──────────────────────────────────────────── */
function batchFromRow(row) {
  if (!row) return null;
  return {
    id: String(row.id || ''),
    chat_id: Number(row.chat_id) || 0,
    user_id: Number(row.user_id) || 0,
    status: String(row.status || ''),
    mode: String(row.mode || ''),
    title_hint: String(row.title_hint || ''),
    prompt_due_ms: Number(row.prompt_due_ms) || 0,
    prompt_message_id: Number(row.prompt_message_id) || 0,
    status_message_id: Number(row.status_message_id) || 0,
    prompt_lock_ms: Number(row.prompt_lock_ms) || 0,
    lease_until_ms: Number(row.lease_until_ms) || 0,
    processed_count: Number(row.processed_count) || 0,
    attempts: Number(row.attempts) || 0,
    last_error: String(row.last_error || ''),
    result_kind: String(row.result_kind || ''),
    result_id: String(row.result_id || ''),
    result_json: payloadValue(row.result_json) || {},
    created_ms: Number(row.created_ms) || 0,
    updated_ms: Number(row.updated_ms) || 0
  };
}

export function cleanText(value, maxLength) {
  const text = String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return maxLength ? text.slice(0, maxLength) : text;
}

export function cleanError(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot')
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, 'postgres://')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function randomHex(bytes) {
  const buffer = new Uint8Array(bytes || 8);
  crypto.getRandomValues(buffer);
  return Array.from(buffer).map(function (byte) {
    return byte.toString(16).padStart(2, '0');
  }).join('');
}
