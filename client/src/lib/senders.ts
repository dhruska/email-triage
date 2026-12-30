import type { InboxSender } from '@/api';

/** Emails ticked or unticked by hand, by ID. Anything else is ticked unless you kept it. */
export type Ticks = ReadonlyMap<string, boolean>;

/** The emails Archive covers for a sender: all but kept ones, as changed by hand. */
export function tickedIds(sender: Pick<InboxSender, 'ids' | 'keptIds'>, ticks: Ticks): string[] {
  return [
    ...sender.ids.filter((id) => ticks.get(id) ?? true),
    ...sender.keptIds.filter((id) => ticks.get(id) ?? false),
  ];
}

const KEY = 'inbox-group-by-sender';

/** Whether this device shows the inbox by sender. Off when the browser won't store it. */
export function groupsBySender(): boolean {
  try {
    return localStorage.getItem(KEY) === 'yes';
  } catch {
    return false;
  }
}

export function rememberGroupsBySender(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, 'yes');
    else localStorage.removeItem(KEY);
  } catch {
    // Not remembered; the toggle still works until the page closes.
  }
}
