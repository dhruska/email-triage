import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { pushDevices, questions } from '../db/schema.js';
import type { PushDevice, PushMessage, PushResult } from './send.js';

/*
 * Tells devices with notifications on that an Ask answer is ready. The notification never
 * includes the question or the answer, since it can show on a locked phone. Quiet hours don't
 * hold it: you just asked.
 */

export interface AnswerNotifyOptions {
  send: (device: PushDevice, message: PushMessage) => Promise<PushResult>;
  now: Date;
}

/** Notifies about questions finished since the last call. Returns how many were notified. */
export async function notifyAnswers(db: Db, options: AnswerNotifyOptions): Promise<number> {
  const finished = await db
    .select({ id: questions.id, status: questions.status })
    .from(questions)
    .where(and(isNotNull(questions.finishedAt), isNull(questions.pushedAt)));
  if (finished.length === 0) return 0;

  const devices = await db.select().from(pushDevices);
  for (const device of devices) {
    for (const question of finished) {
      const result = await options.send(device, {
        title:
          question.status === 'answered'
            ? 'Your answer is ready'
            : 'Your question couldn’t be answered',
        url: `/ask?q=${question.id}`,
        tag: `answer-${question.id}`,
      });
      if (result === 'gone') {
        await db.delete(pushDevices).where(eq(pushDevices.id, device.id));
        break;
      }
      if (result === 'sent') {
        await db
          .update(pushDevices)
          .set({ lastUsedAt: options.now })
          .where(eq(pushDevices.id, device.id));
      }
    }
  }
  await db
    .update(questions)
    .set({ pushedAt: options.now })
    .where(
      inArray(
        questions.id,
        finished.map((q) => q.id),
      ),
    );
  return devices.length > 0 ? finished.length : 0;
}
