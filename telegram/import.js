/* =========================================================
   Padanam — Telegram imports into the existing databases
   A question set is written to the admin workspace in
   padanam_sets. Deck cards go to the optional scanned-deck
   database. Both payloads match what the web and Android
   clients already sync and render.
   ========================================================= */

import {
  authConfig,
  databaseConfig,
  deckDatabaseConfig,
  ensureDeckSchema,
  ensureSchema,
  neonBatch,
  neonQuery,
  rows
} from '../functions/_shared.js';

const MAX_SET_TITLE = 160;
const MAX_SUBTOPIC = 120;
const MAX_MAIN_TOPIC = 80;
const MAX_QUESTION_STEM = 4000;
const MAX_ANSWER = 2000;

export async function saveQuestionSet(env, batch, extraction) {
  const auth = authConfig(env);
  if (!auth.configured) {
    throw new Error(auth.error || 'Accounts are not configured in Cloudflare Pages.');
  }
  const database = databaseConfig(env);
  if (!database.configured) {
    throw new Error(database.error || 'The account database is not configured.');
  }
  await ensureSchema(database);

  const workspace = 'admin:' + auth.adminUsername;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const title = cleanText(extraction.title, MAX_SET_TITLE) || 'Scanned paper';
  const subject = cleanText(extraction.subject, 100) || 'General Knowledge';
  const mainTopic = cleanText(extraction.mainTopic, MAX_MAIN_TOPIC) || 'Current Affairs';
  const subTopic = cleanText(extraction.subTopic, MAX_SUBTOPIC) || title;

  const questions = extraction.questions.map(function (question, index) {
    const en = question.en || {};
    const ml = question.ml || null;
    const options = (en.options || []).map(function (option) {
      return cleanText(option, MAX_ANSWER);
    }).filter(Boolean);
    const answer = Number(question.answer);
    const mlStem = ml ? cleanText(ml.stem, MAX_QUESTION_STEM) : '';
    const mlOptions = ml
      ? (ml.options || []).map(function (option) {
        return cleanText(option, MAX_ANSWER);
      }).filter(Boolean)
      : [];
    return {
      id: 'q_' + (index + 1),
      answer: Number.isInteger(answer) && answer >= 0 && answer < options.length ? answer : 0,
      en: {
        stem: cleanText(en.stem, MAX_QUESTION_STEM),
        options: options,
        explanation: cleanText(en.explanation, 1000)
      },
      ml: mlStem && mlOptions.length === options.length ? {
        stem: mlStem,
        options: mlOptions,
        explanation: cleanText(ml.explanation, 1000)
      } : null
    };
  }).filter(function (question) {
    return question.en.stem && question.en.options.length >= 2;
  });

  if (!questions.length) throw new Error('No complete questions were found.');

  const setId = 'set_tg_' + batch.id;
  const payload = {
    id: setId,
    title: title,
    titleMl: '',
    subject: subject,
    mainTopic: mainTopic,
    subTopic: subTopic,
    source: 'scan',
    createdAt: nowIso,
    updatedAt: nowIso,
    questions: questions
  };

  await neonBatch(database, [
    {
      query: 'INSERT INTO padanam_sets ' +
        '(workspace, id, main_topic, sub_topic, updated_ms, payload) ' +
        'VALUES ($1, $2, $3, $4, $5, $6::jsonb) ' +
        'ON CONFLICT (workspace, id) DO UPDATE SET ' +
        'main_topic = EXCLUDED.main_topic, sub_topic = EXCLUDED.sub_topic, ' +
        'updated_ms = EXCLUDED.updated_ms, payload = EXCLUDED.payload',
      params: [workspace, setId, mainTopic, subTopic, nowMs, JSON.stringify(payload)]
    },
    {
      query: 'DELETE FROM padanam_tombstones WHERE kind = \'set\' AND id = $2 ' +
        'AND (workspace = $1 OR workspace LIKE \'user:%\')',
      params: [workspace, setId]
    }
  ]);

  return {
    kind: 'set',
    id: setId,
    title: title,
    count: questions.length,
    mainTopic: mainTopic,
    subTopic: subTopic
  };
}

export async function saveDeckCards(env, batch, extraction) {
  const database = deckDatabaseConfig(env);
  if (!database.configured) {
    throw new Error(
      database.error ||
      'Set DECK_NEON_CONNECTION_STRING in Cloudflare Pages to save deck cards.'
    );
  }
  await ensureDeckSchema(database);

  const nowMs = Date.now();
  const title = cleanText(extraction.title, MAX_SET_TITLE) || 'Scanned deck';
  const mainTopic = cleanText(extraction.mainTopic, MAX_MAIN_TOPIC) || 'Current Affairs';
  const subTopic = cleanText(extraction.subTopic, MAX_SUBTOPIC) || title;
  const deckId = 'scan_tg_' + batch.id;

  const items = extraction.cards.map(function (card, index) {
    const en = card.en || {};
    const ml = card.ml || null;
    return {
      cardId: 'c_' + (index + 1),
      mainTopic: mainTopic,
      subTopic: subTopic,
      language: 'en',
      stem: cleanText(en.question, MAX_QUESTION_STEM),
      answer: cleanText(en.answer, MAX_ANSWER),
      updatedMs: nowMs,
      payload: {
        deckTitle: title,
        stemMl: ml ? cleanText(ml.question, MAX_QUESTION_STEM) : '',
        answerMl: ml ? cleanText(ml.answer, MAX_ANSWER) : '',
        source: 'scan'
      }
    };
  }).filter(function (card) {
    return card.stem && card.answer;
  });

  if (!items.length) throw new Error('No complete deck cards were found.');

  await neonBatch(database, [
    {
      query: 'DELETE FROM padanam_deck_cards WHERE deck_id = $1',
      params: [deckId]
    },
    {
      query: 'INSERT INTO padanam_deck_cards ' +
        '(deck_id, card_id, main_topic, sub_topic, language, stem, answer, updated_ms, payload) ' +
        'SELECT $1, item->>\'cardId\', item->>\'mainTopic\', item->>\'subTopic\', ' +
        'item->>\'language\', item->>\'stem\', item->>\'answer\', ' +
        '(item->>\'updatedMs\')::bigint, item->\'payload\' ' +
        'FROM jsonb_array_elements($2::jsonb) AS item',
      params: [deckId, JSON.stringify(items)]
    }
  ]);

  return {
    kind: 'deck',
    id: deckId,
    title: title,
    count: items.length,
    mainTopic: mainTopic,
    subTopic: subTopic
  };
}

export async function undoTelegramImport(env, batch) {
  if (!batch || !batch.result_kind || !batch.result_id) {
    throw new Error('This batch has no saved import to undo.');
  }

  if (batch.result_kind === 'set') {
    const auth = authConfig(env);
    if (!auth.configured) {
      throw new Error(auth.error || 'Accounts are not configured in Cloudflare Pages.');
    }
    const database = databaseConfig(env);
    if (!database.configured) {
      throw new Error(database.error || 'The account database is not configured.');
    }
    await ensureSchema(database);

    const workspace = 'admin:' + auth.adminUsername;
    const nowMs = Date.now();
    const result = await neonQuery(
      database,
      'WITH deleted AS (' +
        'DELETE FROM padanam_sets WHERE id = $1 RETURNING workspace' +
        '), marked AS (' +
        'INSERT INTO padanam_tombstones (workspace, kind, id, deleted_ms) ' +
        'SELECT workspace, \'set\', $1, $2 FROM deleted ' +
        'ON CONFLICT (workspace, kind, id) DO UPDATE SET ' +
        'deleted_ms = GREATEST(padanam_tombstones.deleted_ms, EXCLUDED.deleted_ms) ' +
        'RETURNING workspace' +
        '), admin_marked AS (' +
        'INSERT INTO padanam_tombstones (workspace, kind, id, deleted_ms) ' +
        'VALUES ($3, \'set\', $1, $2) ' +
        'ON CONFLICT (workspace, kind, id) DO UPDATE SET ' +
        'deleted_ms = GREATEST(padanam_tombstones.deleted_ms, EXCLUDED.deleted_ms) ' +
        'RETURNING workspace' +
        ') SELECT (SELECT COUNT(*) FROM deleted)::int AS deleted',
      [batch.result_id, nowMs, workspace]
    );

    return {
      kind: 'set',
      id: batch.result_id,
      deleted: Number(rows(result)[0] && rows(result)[0].deleted) || 0
    };
  }

  if (batch.result_kind === 'deck') {
    const database = deckDatabaseConfig(env);
    if (!database.configured) {
      throw new Error(database.error || 'The deck database is not configured.');
    }
    await ensureDeckSchema(database);

    const result = await neonQuery(
      database,
      'DELETE FROM padanam_deck_cards WHERE deck_id = $1 RETURNING card_id',
      [batch.result_id]
    );

    let progressCleared = false;
    const main = databaseConfig(env);
    if (main.configured) {
      try {
        await ensureSchema(main);
        const keyPrefix = 'scan:' + batch.result_id + ':';
        await neonQuery(
          main,
          'DELETE FROM padanam_deck_progress WHERE LEFT(card_key, length($1)) = $1',
          [keyPrefix]
        );
        progressCleared = true;
      } catch (err) {
        progressCleared = false;
      }
    }

    return {
      kind: 'deck',
      id: batch.result_id,
      deleted: rows(result).length,
      progressCleared: progressCleared
    };
  }

  throw new Error('This batch has an unknown import type.');
}

function cleanText(value, maxLength) {
  const text = String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return maxLength ? text.slice(0, maxLength) : text;
}
