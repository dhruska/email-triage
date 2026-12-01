import { api } from '@/api';
import { timeAgo } from '@/lib/time';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw } from 'lucide-react';

/** What the problem codes mean for someone looking at the app on their phone. */
function problemHelp(code: string): string | null {
  switch (code) {
    case 'NOT_SIGNED_IN':
    case 'SIGN_IN_EXPIRED':
    case 'CLIENT_CHANGED':
      return 'On the Mac running Email Triage, run npm run gmail:sign-in.';
    case 'CLIENT_FILE':
    case 'GMAIL_API_DISABLED':
      return 'See docs/google-cloud-setup.md on the Mac running Email Triage.';
    default:
      return null;
  }
}

/** First-sync progress, when sync last ran, and any problem with Gmail. */
export function StatusStrip() {
  const status = useQuery({
    queryKey: ['sync'],
    queryFn: api.syncStatus,
    // Checks often during the first sync, so progress moves; otherwise every 15 seconds.
    refetchInterval: (query) => (query.state.data?.firstSyncDone === false ? 3000 : 15_000),
  });
  const data = status.data;
  if (!data) return null;

  if (data.problem) {
    const help = problemHelp(data.problem.code);
    return (
      <div
        role="alert"
        className="flex gap-2 border-b bg-warning-soft px-4 py-2 text-sm text-warning"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <p>
          {data.problem.message}
          {help && <span className="block">{help}</span>}
        </p>
      </div>
    );
  }

  const { total, done, finishedAt } = data.backfill;
  if (!data.firstSyncDone || (total > 0 && !finishedAt)) {
    const percent = total > 0 ? Math.round((done / total) * 100) : 0;
    return (
      <div role="status" className="border-b bg-accent-soft px-4 py-2 text-sm text-accent-ink">
        <div className="flex items-center gap-2">
          <RefreshCw className="size-4 animate-spin" />
          {total > 0 ? `Getting your inbox: ${done} of ${total}` : 'Getting your inbox…'}
        </div>
        {total > 0 && (
          <div className="mt-1.5 h-1 overflow-hidden rounded bg-background/60" aria-hidden="true">
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
      </div>
    );
  }

  return data.lastSyncedAt ? (
    <p className="px-4 pt-2 text-xs text-muted-foreground">Synced {timeAgo(data.lastSyncedAt)}</p>
  ) : null;
}
