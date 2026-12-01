import { TZDate } from '@date-fns/tz';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { messages, pushDevices } from '../db/schema.js';
import type { AlertReason } from '../digest/alerts.js';
import { buildDigest } from '../digest/digest.js';
import { localDate, localTimeZone } from '../digest/editions.js';
import { getAppSettings, type AppSettings } from '../settings.js';
import type { PushDevice, PushMessage, PushResult } from './send.js';

/*
 * Decides which Priority alerts become push notifications, once per email. A notification says
 * why and who from, such as "VIP · Jordan Lee": never the subject or anything from the email's
 * text, since it can show on a locked phone.
 */

/** More new alerts than this at once arrive as one notification. */
export const SUMMARY_OVER = 2;

const PUSH_SETTING: Record<AlertReason, keyof AppSettings> = {
  vip: 'pushVip',
  security: 'pushSecurity',
  'bill-due': 'pushBills',
  priority: 'pushPriority',
  'recruiter-match': 'pushRecruiter',
};

function reasonLabel(reason: AlertReason, deadline: string | null, now: Date, timeZone: string) {
  switch (reason) {
    case 'vip':
      return 'VIP';
    case 'security':
      return 'Security alert';
    case 'priority':
      return 'Priority';
    case 'recruiter-match':
      return 'Recruiter match';
    case 'bill-due': {
      if (!deadline) return 'Bill due soon';
      if (deadline === localDate(now, timeZone)) return 'Bill due today';
      if (deadline === localDate(now, timeZone, 1)) return 'Bill due tomorrow';
      const [y, m, d] = deadline.split('-').map(Number) as [number, number, number];
      const weekday = new TZDate(y, m - 1, d, 12, 0, 0, timeZone).toLocaleDateString('en-US', {
        weekday: 'short',
        timeZone,
      });
      return `Bill due ${weekday}`;
    }
  }
}

/** Whether `now` falls in quiet hours, which may cross midnight. */
export function inQuietHours(now: Date, settings: AppSettings, timeZone: string): boolean {
  if (!settings.quietHours) return false;
  const local = new TZDate(now.getTime(), timeZone);
  const time = `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`;
  const { quietStart: start, quietEnd: end } = settings;
  return start < end ? time >= start && time < end : time >= start || time < end;
}

/** Marks the inbox's current alerts as already notified, so a new device isn't flooded. */
export async function markCurrentAlertsPushed(db: Db, now: Date, timeZone = localTimeZone()) {
  const { alerts } = await buildDigest(db, now, timeZone);
  if (alerts.length === 0) return;
  await db
    .update(messages)
    .set({ pushedAt: now })
    .where(
      and(
        inArray(
          messages.id,
          alerts.map((alert) => alert.id),
        ),
        isNull(messages.pushedAt),
      ),
    );
}

export interface NotifyOptions {
  send: (device: PushDevice, message: PushMessage) => Promise<PushResult>;
  now: Date;
  timeZone?: string;
}

/** Sends notifications for new Priority alerts. Returns how many emails were notified. */
export async function notifyNewAlerts(db: Db, options: NotifyOptions) {
  const timeZone = options.timeZone ?? localTimeZone();
  const { now } = options;
  const devices = await db.select().from(pushDevices);
  if (devices.length === 0) return { notified: 0, held: false };

  const settings = await getAppSettings(db);
  // Held, not dropped: they're still unsent when quiet hours end.
  if (inQuietHours(now, settings, timeZone)) return { notified: 0, held: true };

  const { alerts } = await buildDigest(db, now, timeZone);
  if (alerts.length === 0) return { notified: 0, held: false };
  const unsent = new Set(
    (
      await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            inArray(
              messages.id,
              alerts.map((a) => a.id),
            ),
            isNull(messages.pushedAt),
          ),
        )
    ).map((row) => row.id),
  );
  const fresh = alerts.filter((alert) => unsent.has(alert.id));
  if (fresh.length === 0) return { notified: 0, held: false };

  const wanted = fresh.filter((alert) =>
    alert.reasons.some((reason) => settings[PUSH_SETTING[reason]] === true),
  );
  const sender = (alert: (typeof fresh)[number]) => alert.fromName || alert.fromAddress;
  const notes: PushMessage[] =
    wanted.length > SUMMARY_OVER
      ? [
          {
            title: `${wanted.length} Priority alerts`,
            body: `From ${wanted.slice(0, 3).map(sender).join(', ')}${wanted.length > 3 ? ` and ${wanted.length - 3} more` : ''}`,
            url: '/',
            tag: 'priority-summary',
          },
        ]
      : wanted.map((alert) => {
          const reason = alert.reasons.find((r) => settings[PUSH_SETTING[r]] === true)!;
          return {
            title: `${reasonLabel(reason, alert.deadline, now, timeZone)} · ${sender(alert)}`,
            url: `/m/${alert.id}`,
            tag: `alert-${alert.id}`,
          };
        });

  for (const device of devices) {
    for (const note of notes) {
      const result = await options.send(device, note);
      if (result === 'gone') {
        await db.delete(pushDevices).where(eq(pushDevices.id, device.id));
        break;
      }
      if (result === 'sent') {
        await db.update(pushDevices).set({ lastUsedAt: now }).where(eq(pushDevices.id, device.id));
      }
    }
  }

  // Every new alert counts as handled, even kinds that don't notify, so turning a kind on later
  // doesn't send old ones.
  await db
    .update(messages)
    .set({ pushedAt: now })
    .where(
      inArray(
        messages.id,
        fresh.map((alert) => alert.id),
      ),
    );
  return { notified: wanted.length, held: false };
}
