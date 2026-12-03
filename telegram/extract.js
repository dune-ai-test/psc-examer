/* =========================================================
   Padanam — Telegram page extraction
   Reuses the scanner's provider settings but keeps its own
   server-side prompts. Photos are sent to the provider one at
   a time so each Pages Function step stays inside the
   background budget.
   ========================================================= */

import { MAIN_TOPICS, resolveScanConfig, runExtract } from '../functions/api/scan.js';

const DEFAULT_AI_TIMEOUT_MS = 25000;
const PAGES_MAX_AI_TIMEOUT_MS = 27000;
const WORKER_MAX_AI_TIMEOUT_MS = 180000;
const MIN_AI_TIMEOUT_MS = 10000;
const MAX_ITEMS = 600;
const MAX_IMAGE_BASE64 = 6 * 1024 * 1024;

const SUBJECTS = [
  'Geography',
  'Renaissance',
  'History',
  'Science',
  'Constitution',
  'Malayalam',
  'English',
  'Mathematics',
  'Computer Science',
  'Current Affairs',
  'General Knowledge'
];

export async function extractTelegramPage(env, batch, image, pageIndex, pageCount, onConfig) {
  if (!image || !image.base64) throw new Error('Telegram returned an empty photo.');
  if (image.base64.length > MAX_IMAGE_BASE64) {
    throw new Error('This photo is too large for the scanner. Send a smaller photo or a JPEG/PNG image.');
  }

  const timeoutMs = aiTimeout(env);
  const config = await resolveScanConfig(env);
  if (typeof onConfig === 'function') {
    try {
      await onConfig({
        provider: config.id || '',
        model: config.model || '',
        host: config.host || '',
        ready: !!config.ready,
        timeoutMs: timeoutMs
      });
    } catch (err) {
      /* Diagnostics are best effort. */
    }
  }
  if (!config.ready) {
    throw new Error(config.error || 'The scanning provider is not configured.');
  }

  const prompt = batch.mode === 'deck'
    ? buildDeckPrompt(batch.title_hint, pageIndex, pageCount)
    : buildQuestionPrompt(batch.title_hint, pageIndex, pageCount);

  let raw;
  try {
    raw = await runExtract(config, prompt, [image], timeoutMs);
  } catch (err) {
    const message = err && err.message ? err.message : '';
    if (/timed out|aborted/i.test(message)) {
      throw new Error(
        'The AI model "' + (config.model || config.id || 'configured model') +
        '" did not finish within ' + Math.round(timeoutMs / 1000) +
        's. Switch to a faster vision model in Admin console → AI scanning.'
      );
    }
    throw err;
  }
  return normalizePage(raw, batch.mode, batch.title_hint);
}

function aiTimeout(env) {
  const worker = String(env && env.TELEGRAM_TASK_RUNTIME || '').toLowerCase() === 'worker';
  const max = worker ? WORKER_MAX_AI_TIMEOUT_MS : PAGES_MAX_AI_TIMEOUT_MS;
  const value = parseInt(env && env.TELEGRAM_AI_TIMEOUT_MS, 10);
  if (!Number.isFinite(value)) return Math.min(DEFAULT_AI_TIMEOUT_MS, max);
  return Math.max(MIN_AI_TIMEOUT_MS, Math.min(value, max));
}

export function mergePageResult(current, page, index) {
  const pages = current && current.pages && typeof current.pages === 'object'
    ? Object.assign({}, current.pages)
    : {};
  pages[String(index)] = page;
  return { pages: pages };
}

export function finalizeExtraction(resultJson, mode, titleHint, fallbackTitle) {
  const pages = resultJson && resultJson.pages && typeof resultJson.pages === 'object'
    ? Object.keys(resultJson.pages)
      .map(function (key) { return Number(key); })
      .filter(function (key) { return Number.isFinite(key); })
      .sort(function (a, b) { return a - b; })
      .map(function (key) { return resultJson.pages[String(key)]; })
      .filter(Boolean)
    : [];

  const questions = [];
  const cards = [];
  const seen = Object.create(null);
  const topics = Object.create(null);
  let title = '';
  let subject = '';
  let subTopic = '';
  let mainTopic = '';

  pages.forEach(function (page) {
    if (!page || typeof page !== 'object') return;
    if (!title && page.title) title = clean(page.title, 160);
    if (!subject && page.subject && page.subject !== 'General Knowledge') {
      subject = normalizeSubject(page.subject);
    }
    if (!subTopic && page.subTopic) subTopic = clean(page.subTopic, 120);
    if (page.mainTopic && MAIN_TOPICS.indexOf(page.mainTopic) >= 0) {
      topics[page.mainTopic] = (topics[page.mainTopic] || 0) + 1;
    }

    if (mode === 'deck') {
      (Array.isArray(page.cards) ? page.cards : []).forEach(function (card) {
        const key = (clean(card.en && card.en.question, 500) + '\u0000' +
          clean(card.en && card.en.answer, 500)).toLowerCase();
        if (!key || seen[key] || cards.length >= MAX_ITEMS) return;
        seen[key] = true;
        cards.push(card);
      });
    } else {
      (Array.isArray(page.questions) ? page.questions : []).forEach(function (question) {
        const en = question.en || {};
        const key = (clean(en.stem, 1000) + '\u0000' +
          (Array.isArray(en.options) ? en.options.join('\u0000') : '')).toLowerCase();
        if (!key || seen[key] || questions.length >= MAX_ITEMS) return;
        seen[key] = true;
        questions.push(question);
      });
    }
  });

  const topicNames = Object.keys(topics).sort(function (a, b) {
    return topics[b] - topics[a] || MAIN_TOPICS.indexOf(a) - MAIN_TOPICS.indexOf(b);
  });
  mainTopic = topicNames[0] || '';
  title = title || clean(titleHint, 160) || clean(fallbackTitle, 160) || 'Scanned paper';
  subject = subject || normalizeSubject('');
  if (!MAIN_TOPICS.some(function (item) { return item === mainTopic; })) {
    mainTopic = inferMainTopic(title, subject);
  }
  subTopic = subTopic || title;

  return {
    mode: mode,
    title: title,
    subject: subject,
    mainTopic: mainTopic,
    subTopic: subTopic,
    questions: questions,
    cards: cards
  };
}

function buildQuestionPrompt(titleHint, pageIndex, pageCount) {
  const titleRule = titleHint
    ? 'The user calls this batch "' + clean(titleHint, 160) + '". Use a cleaner version of it as the title if no printed title is visible.'
    : '';

  return [
    'You are a careful exam-question extractor for Kerala PSC (Public Service Commission) question papers.',
    'Read this page image and extract ALL multiple-choice questions visible on it, in reading order.',
    'This is page ' + (pageIndex + 1) + ' of ' + pageCount + ' in one forwarded batch. Do not invent questions that are not on this page.',
    '',
    'Return ONLY a JSON object with this exact shape:',
    '{',
    '  "title": "paper title, or a short descriptive title",',
    '  "subject": "one of: ' + SUBJECTS.join(', ') + '",',
    '  "mainTopic": "one fixed main topic from this list: ' + MAIN_TOPICS.join('; ') + '",',
    '  "subTopic": "short grouping label for this set",',
    '  "questions": [',
    '    {',
    '      "en": { "stem": "question text", "options": ["option A", "option B", "option C", "option D"], "explanation": "brief reason the answer is correct" },',
    '      "ml": { "stem": "Malayalam question", "options": ["A", "B", "C", "D"], "explanation": "Malayalam reason" },',
    '      "answer": 0',
    '    }',
    '  ]',
    '}',
    '',
    'Rules:',
    '- "answer" is the zero-based index of the correct option. Use the answer key or marked answer on the page when present. If no answer is marked, use your own subject knowledge and choose the correct option.',
    '- Return exactly four options per question when four are printed. Keep each option as a separate array item. Do not merge options, add labels like "(a)" or "A.", or invent options that are not on the page.',
    '- Options must stay in the same order in "en" and "ml". The same "answer" index applies to both languages.',
    '- If the paper prints a Malayalam version, extract it in "ml". Otherwise set "ml" to null. The "en" field is required: if a question exists only in Malayalam, put that text in "en".',
    '- "mainTopic" must exactly match one of the fixed topics above. Never invent a new main topic.',
    '- "subTopic" is a short label of two to six words in title case. Use a cleaner version of the title when unsure.',
    '- Preserve Malayalam script exactly. Do not transliterate it.',
    '- Ignore page numbers, instructions, advertisements, and answer-key tables outside the questions.',
    '- Clean up spacing and broken line wraps. Do not include HTML.',
    '- Keep explanations to one or two short sentences. If no explanation can be given, use an empty string.',
    '- If a question is incomplete or has fewer than two options, skip it.',
    '- If this page contains no multiple-choice questions, return an empty questions array.',
    titleRule
  ].filter(Boolean).join('\n');
}

function buildDeckPrompt(titleHint, pageIndex, pageCount) {
  const titleRule = titleHint
    ? 'The user calls this batch "' + clean(titleHint, 160) + '". Use a cleaner version of it as the title if no printed title is visible.'
    : '';

  return [
    'You are a careful study-card extractor for Kerala PSC (Public Service Commission) revision material.',
    'Read this page image and extract ALL question-and-answer cards visible on it, in reading order.',
    'This is page ' + (pageIndex + 1) + ' of ' + pageCount + ' in one forwarded batch. Do not invent cards that are not on this page.',
    '',
    'Return ONLY a JSON object with this exact shape:',
    '{',
    '  "title": "paper or chapter title, or a short descriptive title",',
    '  "subject": "one of: ' + SUBJECTS.join(', ') + '",',
    '  "mainTopic": "one fixed main topic from this list: ' + MAIN_TOPICS.join('; ') + '",',
    '  "subTopic": "short grouping label for this deck",',
    '  "cards": [',
    '    {',
    '      "en": { "question": "question text", "answer": "the single correct answer" },',
    '      "ml": { "question": "Malayalam question", "answer": "Malayalam answer" }',
    '    }',
    '  ]',
    '}',
    '',
    'Rules:',
    '- Each card has exactly one question and one answer. Never return a list of options or an answer index.',
    '- If the page prints multiple-choice questions, use the text of the correct or marked option as the answer. Do not copy the other options.',
    '- If the page is a question-and-answer sheet, use the printed answer. If no answer is printed, use your own subject knowledge and give the correct answer.',
    '- Keep the answer as short as possible while still complete: a name, date, term, number, or one short sentence.',
    '- Skip cards that have no clear question or no answer.',
    '- Do not invent a question, and do not merge two questions into one card.',
    '- If the page prints a Malayalam version, extract it in "ml". Otherwise set "ml" to null. The "en" field is required: if a card exists only in Malayalam, put that text in "en".',
    '- "mainTopic" must exactly match one of the fixed topics above. Never invent a new main topic.',
    '- "subTopic" is a short label of two to six words in title case. Use a cleaner version of the title when unsure.',
    '- Preserve Malayalam script exactly. Do not transliterate it.',
    '- Ignore page numbers, instructions, advertisements, and answer-key tables outside the cards.',
    '- Clean up spacing and broken line wraps. Do not include HTML.',
    '- Do not return explanations, reasons or extra keys. A card is only its question and answer.',
    '- If this page contains no complete question-and-answer cards, return an empty cards array.',
    titleRule
  ].filter(Boolean).join('\n');
}

function normalizePage(raw, mode, titleHint) {
  const parsed = parseJsonLoose(raw);
  if (!parsed) throw new Error('The model returned no data. Try again.');
  let payload = parsed;
  if (Array.isArray(parsed)) {
    payload = mode === 'deck' ? { cards: parsed } : { questions: parsed };
  } else if (payload.data && typeof payload.data === 'object') {
    payload = payload.data;
  }

  if (mode === 'deck') {
    let rawCards = Array.isArray(payload.cards) ? payload.cards : [];
    if (!rawCards.length && Array.isArray(payload.questions)) rawCards = payload.questions;
    const cards = rawCards.map(normalizeCard).filter(Boolean);
    const title = clean(payload.title, 160) || clean(titleHint, 160);
    return {
      title: title,
      subject: normalizeSubject(payload.subject),
      mainTopic: normalizeMainTopic(payload.mainTopic || payload.main_topic, title, payload.subject),
      subTopic: clean(payload.subTopic || payload.sub_topic, 120) || title,
      cards: cards
    };
  }

  let rawQuestions = Array.isArray(payload.questions) ? payload.questions : [];
  if (!rawQuestions.length && Array.isArray(payload.mcqs)) rawQuestions = payload.mcqs;
  const questions = rawQuestions.map(normalizeQuestion).filter(Boolean);
  const title = clean(payload.title, 160) || clean(titleHint, 160);
  return {
    title: title,
    subject: normalizeSubject(payload.subject),
    mainTopic: normalizeMainTopic(payload.mainTopic || payload.main_topic, title, payload.subject),
    subTopic: clean(payload.subTopic || payload.sub_topic, 120) || title,
    questions: questions
  };
}

function normalizeQuestion(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let enRaw = raw.en || raw.English || raw.english;
  if (!enRaw && raw.question) {
    enRaw = { stem: raw.question, options: raw.options, explanation: raw.explanation };
  }
  if (!enRaw) return null;

  const stem = clean(enRaw.stem || enRaw.question || raw.stem, 4000);
  const options = cleanOptions(enRaw.options || raw.options);
  if (!stem || options.length < 2) return null;

  const answer = parseAnswer(
    raw.answer !== undefined ? raw.answer : (enRaw.answer !== undefined ? enRaw.answer : raw.correct),
    options.length
  );

  let ml = null;
  const mlRaw = raw.ml || raw.Malayalam || raw.malayalam;
  if (mlRaw) {
    const mlStem = clean(mlRaw.stem || mlRaw.question, 4000);
    const mlOptions = cleanOptions(mlRaw.options);
    if (mlStem && mlOptions.length === options.length) {
      ml = {
        stem: mlStem,
        options: mlOptions,
        explanation: clean(mlRaw.explanation, 1000)
      };
    }
  }

  return {
    answer: answer,
    en: {
      stem: stem,
      options: options,
      explanation: clean(enRaw.explanation || raw.explanation, 1000)
    },
    ml: ml
  };
}

function answerIndex(value, optionCount) {
  let answer = NaN;
  if (typeof value === 'string') {
    const text = value.trim();
    const letter = text.match(/^(?:option\s*)?([a-d])(?:[).:\s-]|$)/i);
    if (letter) {
      answer = letter[1].toUpperCase().charCodeAt(0) - 65;
    } else if (/^\d+$/.test(text)) {
      answer = parseInt(text, 10);
    }
  } else if (typeof value === 'number') {
    answer = value;
  }
  if (!Number.isInteger(answer) || answer < 0 || answer >= optionCount) return -1;
  return answer;
}

function parseAnswer(value, optionCount) {
  const index = answerIndex(value, optionCount);
  return index >= 0 ? index : 0;
}

function normalizeCard(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let enRaw = raw.en || raw.English || raw.english;
  if (!enRaw) {
    enRaw = {
      question: raw.question || raw.questionEn || raw.stem,
      answer: raw.answer || raw.answerEn || raw.correctAnswer
    };
  }
  const question = clean(enRaw.question || enRaw.stem, 4000);
  const rawAnswer = enRaw.answer !== undefined
    ? enRaw.answer
    : (enRaw.correctAnswer !== undefined
      ? enRaw.correctAnswer
      : (raw.answer !== undefined ? raw.answer : enRaw.a));
  const options = cleanOptions(enRaw.options || raw.options);
  let answer = clean(rawAnswer, 2000);
  if (options.length) {
    const index = answerIndex(rawAnswer, options.length);
    if (index >= 0) answer = options[index];
  }
  if (!question || !answer) return null;

  let ml = null;
  const mlRaw = raw.ml || raw.Malayalam || raw.malayalam;
  if (mlRaw) {
    const mlQuestion = clean(mlRaw.question || mlRaw.stem, 4000);
    const mlAnswer = clean(mlRaw.answer || mlRaw.correctAnswer || mlRaw.a, 2000);
    if (mlQuestion && mlAnswer) {
      ml = { question: mlQuestion, answer: mlAnswer };
    }
  }

  return {
    en: { question: question, answer: answer },
    ml: ml
  };
}

function parseJsonLoose(text) {
  const value = String(text || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(value);
  } catch (err) {
    const start = value.indexOf('{');
    const end = value.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(value.slice(start, end + 1)); } catch (err2) { /* fall through */ }
    }
    throw new Error('The AI reply was not valid JSON. Try again, or send a clearer photo.');
  }
}

function cleanOptions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map(function (option) {
    return clean(option, 2000);
  }).filter(Boolean);
}

function normalizeSubject(value) {
  const subject = clean(value, 100);
  if (!subject) return 'General Knowledge';
  const lower = subject.toLowerCase();
  const exact = SUBJECTS.filter(function (name) {
    return name.toLowerCase() === lower;
  })[0];
  if (exact) return exact;
  const partial = SUBJECTS.filter(function (name) {
    const candidate = name.toLowerCase();
    return candidate.indexOf(lower) >= 0 || lower.indexOf(candidate) >= 0;
  });
  return partial.length === 1 ? partial[0] : 'General Knowledge';
}

function normalizeMainTopic(value, title, subject) {
  const cleanValue = clean(value, 80).toLowerCase();
  if (cleanValue) {
    const exact = MAIN_TOPICS.filter(function (topic) {
      return topic.toLowerCase() === cleanValue;
    })[0];
    if (exact) return exact;
    const partial = MAIN_TOPICS.filter(function (topic) {
      const candidate = topic.toLowerCase();
      return candidate.indexOf(cleanValue) >= 0 || cleanValue.indexOf(candidate) >= 0;
    });
    if (partial.length === 1) return partial[0];
  }
  return inferMainTopic(title, subject);
}

function inferMainTopic(title, subject) {
  const text = (String(title || '') + ' ' + String(subject || '')).toLowerCase();

  if (/geograph/.test(text)) {
    return /kerala/.test(text) ? 'Kerala - World Geography' : 'Indian Geography';
  }
  if (/renaissance|world history|kerala history|history of kerala/.test(text)) {
    return 'Kerala - World History';
  }
  if (/indian history|history/.test(text)) return 'Indian History';
  if (/constitution|polity|civics/.test(text)) return 'Constitution';
  if (/econom/.test(text)) return 'Economics';
  if (/english/.test(text)) return 'English';
  if (/malayalam/.test(text)) return 'Malayalam';
  if (/math|mental ability|reasoning|aptitude|numerical/.test(text)) {
    return 'Mathematics & Mental Ability';
  }
  if (/computer|information technology|\bict\b|internet|software/.test(text)) {
    return 'Information Technology';
  }
  if (/biology|botany|zoology|public health|medical|nursing|health/.test(text)) {
    return 'Biology & Public Health';
  }
  if (/physics|chemistry|science/.test(text)) return 'Physical Science';
  if (/governance|administration|kerala/.test(text)) return 'Kerala Governance';
  return 'Current Affairs';
}

function clean(value, maxLength) {
  const text = String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"']+|[\s"']+$/g, '')
    .trim();
  return maxLength ? text.slice(0, maxLength) : text;
}
