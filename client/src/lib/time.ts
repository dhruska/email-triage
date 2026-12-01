/** A short time for the inbox: 9:41 AM today, Mon this week, then Nov 24 or Nov 24, 2025. */
export function shortTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const days = (now.getTime() - date.getTime()) / 86_400_000;
  if (days < 6) return date.toLocaleDateString('en-US', { weekday: 'short' });
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}

/** "just now", "5 minutes ago", "2 hours ago", for how recently sync ran. */
export function timeAgo(iso: string, now = new Date()): string {
  const seconds = Math.max(0, (now.getTime() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

const clock = (date: Date) =>
  date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();

/** Midnight at the start of a date's day, in local time. */
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Whole days from `now`'s day to `date`'s day: 0 today, 1 tomorrow, −1 yesterday. */
function dayDifference(date: Date, now: Date): number {
  return Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86_400_000);
}

/** When a digest's window began: "7:00 am", "6:00 pm yesterday", or "6:00 pm Sat". */
export function sinceLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const days = dayDifference(date, now);
  if (days === 0) return clock(date);
  if (days === -1) return `${clock(date)} yesterday`;
  return `${clock(date)} ${date.toLocaleDateString('en-US', { weekday: 'short' })}`;
}

/** A due date (YYYY-MM-DD): "Due today", "Due tomorrow", "Due Thu", then "Due Dec 18". */
export function dueLabel(deadline: string, now = new Date()): string {
  const [year, month, day] = deadline.split('-').map(Number) as [number, number, number];
  const date = new Date(year, month - 1, day);
  const days = dayDifference(date, now);
  if (days < 0) return 'Was due';
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days < 7) return `Due ${date.toLocaleDateString('en-US', { weekday: 'short' })}`;
  return `Due ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}
