/* =========================================================
   Padanam — small Telegram Bot API client
   Every method is called server-side. Errors never include
   the bot token or the webhook secret.
   ========================================================= */

const API_BASE = 'https://api.telegram.org';
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const DEFAULT_API_TIMEOUT = 15000;
const DEFAULT_DOWNLOAD_TIMEOUT = 20000;

export async function callTelegram(config, method, payload, timeoutMs) {
  if (!config || !config.token) throw new Error('TELEGRAM_BOT_TOKEN is not set.');
  const timeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_API_TIMEOUT;
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, timeout);

  try {
    const response = await fetch(
      API_BASE + '/bot' + config.token + '/' + method,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
        signal: controller.signal
      }
    );
    const text = await response.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (err) { data = null; }
    }

    if (!response.ok || !data || data.ok !== true) {
      const description = data && data.description
        ? String(data.description)
        : 'Telegram returned HTTP ' + response.status + '.';
      const error = new Error(description.slice(0, 300));
      error.telegramCode = data && data.error_code ? Number(data.error_code) : response.status;
      throw error;
    }
    return data.result;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Telegram did not respond in time.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function sendMessage(config, chatId, text, replyMarkup) {
  return callTelegram(config, 'sendMessage', {
    chat_id: chatId,
    text: clampText(text, 3900),
    disable_web_page_preview: true,
    reply_markup: replyMarkup || undefined
  });
}

export async function editMessageText(config, chatId, messageId, text, replyMarkup) {
  try {
    return await callTelegram(config, 'editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text: clampText(text, 3900),
      disable_web_page_preview: true,
      reply_markup: replyMarkup || { inline_keyboard: [] }
    });
  } catch (err) {
    if (/message is not modified/i.test(err && err.message ? err.message : '')) return null;
    throw err;
  }
}

export async function answerCallbackQuery(config, callbackId, text, showAlert) {
  try {
    return await callTelegram(config, 'answerCallbackQuery', {
      callback_query_id: callbackId,
      text: clampText(text || '', 180),
      show_alert: !!showAlert
    }, 10000);
  } catch (err) {
    return null;
  }
}

export function sendChatAction(config, chatId, action) {
  return callTelegram(config, 'sendChatAction', {
    chat_id: chatId,
    action: action || 'typing'
  }, 8000).catch(function () { return null; });
}

export function getTelegramFile(config, fileId) {
  return callTelegram(config, 'getFile', { file_id: fileId }, 15000);
}

export async function downloadTelegramFile(config, filePath) {
  if (!filePath) throw new Error('Telegram did not return a file path.');
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, DEFAULT_DOWNLOAD_TIMEOUT);

  try {
    const response = await fetch(
      API_BASE + '/file/bot' + config.token + '/' + String(filePath).replace(/^\/+/, ''),
      { signal: controller.signal }
    );
    if (!response.ok) {
      throw new Error('Telegram could not download this photo (HTTP ' + response.status + ').');
    }
    const declared = parseInt(response.headers.get('content-length') || '0', 10);
    if (declared > MAX_FILE_BYTES) {
      throw new Error('This photo is larger than Telegram\'s 20 MB download limit.');
    }
    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0) {
      throw new Error('Telegram returned an empty photo.');
    }
    if (buffer.byteLength > MAX_FILE_BYTES) {
      throw new Error('This photo is larger than Telegram\'s 20 MB download limit.');
    }
    const bytes = new Uint8Array(buffer);
    return {
      bytes: bytes,
      base64: bytesToBase64(bytes),
      size: bytes.length
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Telegram did not send the photo in time.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function inlineKeyboard(rows) {
  return { inline_keyboard: rows };
}

export function callbackButton(text, data) {
  return { text: text, callback_data: data };
}

export function urlButton(text, url) {
  return { text: text, url: url };
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function clampText(value, max) {
  const text = String(value === null || value === undefined ? '' : value);
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}
