import { api } from '@/api';
import { timeAgo } from '@/lib/time';
import { refreshMail } from '@/lib/useArchive';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useRef } from 'react';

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
    case 'MODEL_OFFLINE':
    case 'MODEL_TIMEOUT':
    case 'MODEL_ERROR':
      return 'New mail keeps its rule category, or waits in Unsorted, until the model is back.';
    case 'MODEL_MISSING':
      return 'Or set OLLAMA_MODEL in .env on the Mac to a model you’ve already downloaded.';
    case 'MODEL_CLOUD':
    case 'MODEL_UNSUITABLE':
      return 'Set OLLAMA_MODEL in .env on the Mac to another model.';
    default:
      return null;
  }
}

/** First-sync progress, sorting progress, when sync last ran, and problems with Gmail or the model. */
export function StatusStrip() {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ['sync'],
    queryFn: api.syncStatus,
    // Checks often while there's progress to show; otherwise every 15 seconds.
    refetchInterval: (query) => {
      const data = query.state.data;
      return data && (!data.firstSyncDone || data.model.waiting > 0) ? 3000 : 15_000;
    },
  });
  const data = status.data;

  // When a sync brings in mail or the model sorts some, refresh Today and the Inbox, so alerts and
  // categories show up without leaving the page. Skipped while archiving or moving mail, which
  // refreshes them itself when it's done.
  const progress = data ? `${data.lastSyncedAt}|${data.backfill.done}|${data.model.waiting}` : null;
  const lastProgress = useRef(progress);
  useEffect(() => {
    if (progress === null || progress === lastProgress.current) return;
    const first = lastProgress.current === null;
    lastProgress.current = progress;
    if (!first && queryClient.isMutating() === 0) refreshMail(queryClient);
  }, [progress, queryClient]);

  if (!data) return null;

  const problems = [data.problem, data.model.problem].filter((p) => p !== null);
  if (problems.length > 0) {
    return (
      <div role="alert" className="border-b bg-warning-soft px-4 py-2 text-sm text-warning">
        {problems.map((problem) => {
          const help = problemHelp(problem.code);
          return (
            <p key={problem.code} className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>
                {problem.message}
                {help && <span className="block">{help}</span>}
              </span>
            </p>
          );
        })}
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

  const waiting = data.model.waiting;
  if (!data.lastSyncedAt && waiting === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 px-4 pt-2 text-xs text-muted-foreground">
      {data.lastSyncedAt && <span>Synced {timeAgo(data.lastSyncedAt)}</span>}
      {data.lastSyncedAt && waiting > 0 && <span aria-hidden="true">·</span>}
      {waiting > 0 && (
        <span role="status" className="inline-flex items-center gap-1">
          <Sparkles className="size-3.5" />
          Sorting with the local model: {waiting} left
        </span>
      )}
    </p>
  );
}
