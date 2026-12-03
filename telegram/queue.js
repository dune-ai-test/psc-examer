/* =========================================================
   Padanam — Telegram queue dispatch
   Pages Functions can produce to a Cloudflare Queue but
   cannot consume one. When the TELEGRAM_TASKS producer is
   bound, the telegram/worker.js consumer runs the slow AI
   work with the queue's 15-minute wall-clock budget.
   ========================================================= */

const TASKS = ['prompt', 'run', 'recover'];
const BATCH_ID = /^b_[a-z0-9]{6,40}$/;

export async function enqueueTelegramTask(env, task, batchId) {
  const queue = env && env.TELEGRAM_TASKS;
  if (!queue || typeof queue.send !== 'function') return false;
  if (TASKS.indexOf(task) < 0) return false;
  if (task !== 'recover' && !BATCH_ID.test(String(batchId || ''))) return false;

  try {
    await queue.send({
      task: task,
      batchId: String(batchId || '')
    });
    console.log(JSON.stringify({
      event: 'padanam-telegram-queue',
      task: task,
      batchId: String(batchId || '')
    }));
    return true;
  } catch (err) {
    console.error('Telegram queue send failed: ' + (err && err.message ? err.message : 'unknown error'));
    return false;
  }
}
