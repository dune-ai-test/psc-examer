/* =========================================================
   Padanam — Telegram queue consumer Worker
   The Pages webhook enqueues one task per message. This Worker
   consumes the queue and runs the Telegram/Neon/AI work with
   the queue's 15-minute wall-clock budget, so a slow vision
   model can take one to two minutes without hitting the Pages
   background limit.
   ========================================================= */

import { telegramConfig } from './config.js';
import { failTelegramTaskBatch, runTelegramTask } from './tasks.js';

const TASKS = ['prompt', 'run', 'recover'];
const BATCH_ID = /^b_[a-z0-9]{6,40}$/;

export default {
  async queue(batch, env) {
    const config = telegramConfig(env, env.PADANAM_WEB_URL || '');

    if (!config.configured) {
      console.error('Telegram worker is not configured: ' + config.errors.join(' '));
      batch.messages.forEach(function (message) { message.ack(); });
      return;
    }

    for (const message of batch.messages) {
      const body = message.body && typeof message.body === 'object' ? message.body : {};
      const task = String(body.task || '');
      const batchId = String(body.batchId || '');

      if (TASKS.indexOf(task) < 0) {
        message.ack();
        continue;
      }
      if (task !== 'recover' && !BATCH_ID.test(batchId)) {
        message.ack();
        continue;
      }

      console.log(JSON.stringify({
        event: 'padanam-telegram-task',
        task: task,
        batchId: batchId
      }));

      try {
        /*
         * The task runner catches ordinary import failures and marks
         * the batch failed. An exception here is unexpected (for
         * example a database outage), so fail the batch and ack the
         * message instead of retrying the same visible error.
         */
        await runTelegramTask({ env: env }, config, task, batchId);
      } catch (err) {
        const error = err && err.message ? err.message : 'The Telegram task failed.';
        console.error(JSON.stringify({
          event: 'padanam-telegram-task-error',
          task: task,
          batchId: batchId,
          error: error.slice(0, 300)
        }));
        if (batchId) {
          await failTelegramTaskBatch(config, batchId, error).catch(function () { return null; });
        }
      }

      message.ack();
    }
  }
};
