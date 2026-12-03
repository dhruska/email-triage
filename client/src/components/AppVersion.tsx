import { api, type Commit, type UpdateInfo, type UpdateStep } from '@/api';
import { Section } from '@/components/Section';
import { Button } from '@/components/ui/button';
import { timeAgo } from '@/lib/time';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

const STEP_NAMES: Record<UpdateStep, string> = {
  backup: 'Backing up the database',
  pull: 'Getting the latest code',
  install: 'Installing',
  build: 'Building',
  migrate: 'Updating the database',
  restart: 'Restarting',
  start: 'Checking the new version started',
  rollback: 'Going back to the previous version',
};

/** How long to wait for an update to begin before saying it didn't. */
const START_TIMEOUT_MS = 30_000;
const SHOWN_COMMITS = 10;

const short = (commit: string) => commit.slice(0, 7);

/**
 * Which version is running, what's new on GitHub, and the Update button. The update runs on the
 * Mac in its own job, which restarts the app partway, so this keeps asking how it's going, rides
 * out the restart, and reloads the page once the new version is running.
 */
export function AppVersion() {
  // After pressing Update: the earliest start time that counts as that update.
  const [since, setSince] = useState<number | null>(null);
  const [notStarted, setNotStarted] = useState(false);
  const check = useMutation({ mutationFn: api.checkForUpdates });
  const start = useMutation({
    mutationFn: api.startUpdate,
    onSuccess: ({ requestedAt }) => {
      setNotStarted(false);
      setSince(Date.parse(requestedAt));
    },
  });

  /** The update pressed here, once it has begun, by its recorded start time. */
  const isOurs = (data: UpdateInfo | undefined) =>
    since !== null && data?.status != null && Date.parse(data.status.startedAt) >= since;
  /**
   * Following an update: one pressed here until it finishes or fails to begin, or any update
   * running, such as one started on another device.
   */
  const isWatching = (data: UpdateInfo | undefined) =>
    Boolean(data?.running) ||
    (since !== null && !notStarted && !(isOurs(data) && data!.status!.state !== 'running'));

  const info = useQuery({
    queryKey: ['update'],
    queryFn: api.update,
    // During the restart the app doesn't answer for a moment; keep asking every 2 seconds.
    retry: false,
    refetchInterval: (query) => (isWatching(query.state.data) ? 2000 : false),
  });

  const data = info.data;
  const status = data?.status ?? null;
  const watched = isOurs(data);
  const watching = isWatching(data);

  // The start time of a running update this page has seen, so it reloads when that one succeeds.
  const seenRunning = useRef<string | null>(null);
  useEffect(() => {
    if (!status) return;
    if (status.state === 'running') seenRunning.current = status.startedAt;
    // The new version's app code loads with the page.
    else if (
      status.state === 'succeeded' &&
      (watched || seenRunning.current === status.startedAt)
    ) {
      window.location.reload();
    }
  }, [status, watched]);

  useEffect(() => {
    if (since === null || notStarted || watched) return;
    const timer = setTimeout(() => setNotStarted(true), START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [since, notStarted, watched]);

  if (!data) {
    return (
      <Section title="App version">
        {info.isError ? (
          <p role="alert" className="text-sm text-negative">
            {info.error.message}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )}
      </Section>
    );
  }

  const current = data.current;
  return (
    <Section title="App version">
      <p className="text-sm">
        {current ? (
          <>
            Running <code>{short(current.commit)}</code>, {current.title}
            <span className="text-muted-foreground"> · from {timeAgo(current.date)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">The running version is unknown.</span>
        )}
      </p>

      {!data.available ? (
        <p className="text-sm text-muted-foreground">
          Updating from the app works only on the always-on Mac, once deploy/update.sh has run
          there.
        </p>
      ) : watching ? (
        <div role="status" className="space-y-1 text-sm">
          <p className="font-medium">
            {info.isError
              ? 'Restarting…'
              : status?.state === 'running' && (watched || data.running)
                ? `${STEP_NAMES[status.step]}…`
                : 'Starting the update…'}
          </p>
          <p className="text-muted-foreground">
            This takes a few minutes. The app restarts near the end, then this page reloads.
          </p>
        </div>
      ) : (
        <>
          {status && <LastUpdate status={status} logPath={data.logPath} />}
          {notStarted && (
            <p role="alert" className="text-sm text-negative">
              The update didn’t start. On the Mac, run deploy/update.sh once, which installs the
              updater, then try again.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={check.isPending}
              onClick={() => check.mutate()}
            >
              {check.isPending ? 'Checking…' : 'Check for updates'}
            </Button>
            {check.data && check.data.pending.length > 0 && (
              <Button type="button" disabled={start.isPending} onClick={() => start.mutate()}>
                {start.isPending ? 'Starting…' : 'Update now'}
              </Button>
            )}
          </div>
          {check.data && <Pending commits={check.data.pending} />}
          {(check.error ?? start.error) && (
            <p role="alert" className="text-sm text-negative">
              {(check.error ?? start.error)!.message}
            </p>
          )}
        </>
      )}
    </Section>
  );
}

function Pending({ commits }: { commits: Commit[] }) {
  if (commits.length === 0) {
    return (
      <p role="status" className="text-sm">
        You’re up to date.
      </p>
    );
  }
  const more = commits.length - SHOWN_COMMITS;
  return (
    <div className="space-y-1 text-sm">
      <p>
        {commits.length === 1 ? '1 change' : `${commits.length} changes`} on GitHub since this
        version:
      </p>
      <ul className="list-disc space-y-0.5 pl-5">
        {commits.slice(0, SHOWN_COMMITS).map((commit) => (
          <li key={commit.commit}>{commit.title}</li>
        ))}
      </ul>
      {more > 0 && <p className="text-muted-foreground">and {more} more</p>}
    </div>
  );
}

function LastUpdate({
  status,
  logPath,
}: {
  status: NonNullable<UpdateInfo['status']>;
  logPath: string | null;
}) {
  if (status.state === 'succeeded') {
    return (
      <p className="text-sm text-muted-foreground">
        Last updated {status.finishedAt ? timeAgo(status.finishedAt) : ''}
        {status.to && (
          <>
            , to <code>{short(status.to)}</code>
          </>
        )}
        .
      </p>
    );
  }
  if (status.state === 'failed') {
    return (
      <p role="alert" className="text-sm text-warning">
        The last update stopped at “{STEP_NAMES[status.step]}”.{' '}
        {status.onPreviousVersion
          ? 'Email Triage is still on the version it started from.'
          : 'It may not have gone back to the version it started from.'}
        {logPath && <> Details are in {logPath} on the Mac.</>}
      </p>
    );
  }
  return null;
}
