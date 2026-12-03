/* =========================================================
   Padanam — Telegram message copy and status updates
   Plain text only: extracted titles and errors are never
   interpreted as HTML or Markdown.
   ========================================================= */

import {
  editMessageText,
  inlineKeyboard,
  callbackButton,
  sendMessage,
  urlButton
} from './api.js';
import { cleanError, cleanText, setBatchStatusMessage } from './db.js';

export function startText() {
  return [
    'Padanam scanner is ready.',
    '',
    'Forward one or more question-paper photos here. You do not need to download them first.',
    'I will ask whether to save them as a four-option question set or as deck cards, read them with the AI provider configured in Padanam, and save the result.',
    '',
    'Send /help for commands. Send /cancel to discard the current batch.'
  ].join('\n');
}

export function helpText() {
  return [
    'Padanam Telegram scanner',
    '',
    'Forward one or more question-paper photos here. I collect them into one batch, ask for the save mode, extract the content with your configured AI provider, and write it to Padanam.',
    '',
    'Commands',
    '/cancel — discard the current batch',
    '/retry — retry the last failed batch',
    '/undo — remove the last saved import',
    '/status — show the current batch',
    '/logs — show recent diagnostics for the last batch',
    '/id — show your Telegram ID',
    '',
    'Question-set imports go to the admin library and appear in the web and Android apps after the next sync. New sets stay admin-only until you assign them.',
    'Deck imports go to the shared scanned-deck library.',
    '',
    'Photos are downloaded only for extraction. Padanam stores the extracted text, not the images.'
  ].join('\n');
}

export function modePromptText(count) {
  return [
    plural(count, 'photo') + ' received.',
    '',
    'How should I save ' + (count === 1 ? 'it' : 'them') + '?',
    '• Question set — four-option MCQs with answers',
    '• Deck cards — one question and one answer per card'
  ].join('\n');
}

export function modeKeyboard(batchId) {
  return inlineKeyboard([
    [
      callbackButton('Question set', 'mode:set:' + batchId),
      callbackButton('Deck cards', 'mode:deck:' + batchId)
    ],
    [callbackButton('Cancel', 'cancel:' + batchId)]
  ]);
}

export function statusText(batch, photoTotal, extra) {
  const count = Number(photoTotal) || 0;
  const base = [];
  if (batch.title_hint) base.push('Batch: ' + cleanText(batch.title_hint, 160), '');

  if (batch.status === 'collecting') {
    base.push(plural(count, 'photo') + ' received.');
    base.push('Send more photos, or wait a moment for the mode buttons.');
  } else if (batch.status === 'awaiting_mode') {
    base.push(plural(count, 'photo') + ' ready.');
    base.push('Choose Question set or Deck cards above.');
  } else if (batch.status === 'processing') {
    base.push('Reading photo ' + Math.min(batch.processed_count + 1, Math.max(count, 1)) + ' of ' + Math.max(count, 1) + '…');
    base.push('This can take a few seconds.');
  } else if (batch.status === 'failed') {
    base.push('The last attempt failed.');
    if (batch.last_error) base.push('', cleanError(batch.last_error));
  } else if (batch.status === 'done') {
    base.push('This batch is already saved.');
  } else if (batch.status === 'undoing') {
    base.push('Removing the saved import…');
  } else if (batch.status === 'undone') {
    base.push('The saved import was removed.');
  } else if (batch.status === 'cancelled') {
    base.push('This batch was cancelled.');
  } else if (batch.status === 'expired') {
    base.push('This batch expired. Send the photos again.');
  } else {
    base.push('Batch status: ' + (batch.status || 'unknown'));
  }
  if (extra) base.push('', extra);
  return base.join('\n');
}

export function logsText(batch, events) {
  const lines = [
    'Diagnostics',
    '',
    'Batch: ' + batch.id,
    'Status: ' + (batch.status || 'unknown'),
    'Mode: ' + (batch.mode || 'not chosen'),
    'Photos processed: ' + (Number(batch.processed_count) || 0),
    'Last error: ' + (batch.last_error ? cleanError(batch.last_error) : 'none')
  ];

  const items = Array.isArray(events) ? events : [];
  if (/timed out|did not finish within/i.test(batch.last_error || '')) {
    lines.push('', 'The AI call hit the bot\'s time limit. With the queue Worker enabled, raise TELEGRAM_AI_TIMEOUT_MS (maximum 180000). Otherwise switch to a faster vision model in Admin console → AI scanning, or send a tighter crop.');
  }
  if (!items.length) {
    lines.push('', 'No events recorded yet. Send /logs again after the next attempt.');
    return lines.join('\n');
  }

  lines.push('', 'Recent events:');
  items.forEach(function (event) {
    const detail = formatEventDetail(event.detail);
    let line = formatEventTime(event.event_ms) + ' ' + (event.stage || 'event');
    if (detail) line += ' — ' + detail;
    lines.push(line.length > 220 ? line.slice(0, 219) + '…' : line);
  });
  return lines.join('\n');
}

export function savedMessage(result, origin) {
  const lines = [];
  let keyboard = null;

  if (result.kind === 'set') {
    lines.push('Saved to the admin library');
    lines.push('');
    lines.push('Question set: ' + result.title);
    lines.push('Questions: ' + result.count);
    lines.push('Topic: ' + topicLine(result.mainTopic, result.subTopic));
    lines.push('');
    lines.push('Open Padanam to review it. New sets stay in the admin library until you assign them to learners.');
    const url = origin ? origin + '/#/set/' + encodeURIComponent(result.id) : '';
    const rows = [];
    if (url) rows.push([urlButton('Open in Padanam', url)]);
    rows.push([callbackButton('Undo import', 'undo:' + result.batchId)]);
    keyboard = inlineKeyboard(rows);
  } else {
    lines.push('Saved to the deck library');
    lines.push('');
    lines.push('Deck: ' + result.title);
    lines.push('Cards: ' + result.count);
    lines.push('Topic: ' + topicLine(result.mainTopic, result.subTopic));
    lines.push('');
    lines.push('The cards are available in the shared scanned-deck library on the web and in the app.');
    const url = origin ? origin + '/#/decks' : '';
    const rows = [];
    if (url) rows.push([urlButton('Open decks', url)]);
    rows.push([callbackButton('Undo import', 'undo:' + result.batchId)]);
    keyboard = inlineKeyboard(rows);
  }

  return { text: lines.join('\n'), keyboard: keyboard };
}

export function failureMessage(batchId, error) {
  return {
    text: [
      'Could not finish this batch',
      '',
      cleanError(error) || 'The AI provider did not return usable content.',
      '',
      'Tap Retry to read the same photos again, or send new photos.',
      'Send /logs to see which step failed.'
    ].join('\n'),
    keyboard: inlineKeyboard([
      [callbackButton('Retry', 'retry:' + batchId)],
      [callbackButton('Cancel', 'cancel:' + batchId)]
    ])
  };
}

export function cancelledMessage() {
  return 'Batch cancelled. Forward new photos whenever you are ready.';
}

export function undoneMessage(result) {
  if (result && result.kind === 'set') {
    return [
      'Import removed',
      '',
      'The question set was deleted from the admin library. Any copies already assigned to learners were removed too. Devices will drop it on the next sync.'
    ].join('\n');
  }
  return [
    'Import removed',
    '',
    'The deck cards from this batch were deleted. Devices will drop them when they reload the deck library.'
  ].join('\n');
}

export async function sendOrEditStatus(config, batch, text, keyboard) {
  const messageId = Number(batch.status_message_id || batch.prompt_message_id || 0);
  if (messageId) {
    try {
      await editMessageText(config, batch.chat_id, messageId, text, keyboard || { inline_keyboard: [] });
      if (messageId !== Number(batch.status_message_id)) {
        await setBatchStatusMessage(config, batch.id, messageId, Date.now());
      }
      return messageId;
    } catch (err) {
      /* The old message may be too old to edit. Send a new one below. */
    }
  }

  const sent = await sendMessage(config, batch.chat_id, text, keyboard);
  const sentId = Number(sent && sent.message_id) || 0;
  if (sentId) {
    await setBatchStatusMessage(config, batch.id, sentId, Date.now());
  }
  return sentId;
}

export function topicLine(mainTopic, subTopic) {
  const main = cleanText(mainTopic, 80);
  const sub = cleanText(subTopic, 120);
  if (main && sub) return main + ' · ' + sub;
  return main || sub || 'General';
}

export function plural(count, word) {
  const value = Number(count) || 0;
  return value + ' ' + word + (value === 1 ? '' : 's');
}

function formatEventTime(ms) {
  const value = Number(ms) || 0;
  if (!value) return '--:--:--';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata'
    }).format(new Date(value));
  } catch (err) {
    return new Date(value).toISOString().slice(11, 19);
  }
}

function formatEventDetail(detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return '';
  return Object.keys(detail).slice(0, 8).map(function (key) {
    let value = detail[key];
    if (value === null || value === undefined) value = '';
    if (typeof value === 'object') value = JSON.stringify(value);
    const text = cleanText(value, 120);
    return key + '=' + (text || '(empty)');
  }).join(', ');
}
