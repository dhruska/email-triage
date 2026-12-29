import {
  api,
  type DecidedSender,
  type QueueSender,
  type UnsubscribeQueue,
  type UnsubscribeResult,
} from '@/api';
import { MoveToSelect } from '@/components/MoveToSelect';
import { Button } from '@/components/ui/button';
import { CATEGORY_NAMES, type Category } from '@/lib/categories';
import { refreshMail } from '@/lib/useArchive';
import { cn } from '@/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Archive, Copy, ExternalLink, Mail, MailX } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';

/** The most emails one unarchive request takes. */
const ARCHIVE_LIMIT = 1000;

const card = 'overflow-hidden border-y bg-card sm:mx-4 sm:rounded-lg sm:border';

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

async function copyBlockedHost(host: string) {
  try {
    await navigator.clipboard.writeText(host);
    toast(`Copied ${host}`);
  } catch {
    toast.error(`Couldn’t copy. The address to allow is ${host}.`);
  }
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-2">
      <h2 className="px-4 text-sm font-semibold">
        {title}{' '}
        {count !== undefined && (
          <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
        )}
      </h2>
      {children}
    </section>
  );
}

function SenderName({ sender }: { sender: QueueSender }) {
  return (
    <div className="min-w-0">
      <div className="truncate font-medium">{sender.name || sender.address}</div>
      {sender.name && (
        <div className="truncate text-xs text-muted-foreground">{sender.address}</div>
      )}
    </div>
  );
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['unsubscribe'] });
    refreshMail(queryClient);
  };
}

/** Puts archived mail back in the inbox. */
async function unarchiveAll(archived: string[]) {
  for (let start = 0; start < archived.length; start += ARCHIVE_LIMIT) {
    await api.unarchive(archived.slice(start, start + ARCHIVE_LIMIT));
  }
}

/** Puts archived mail back and the sender back in the queue. */
async function undoUnsubscribe(address: string, archived: string[]) {
  await unarchiveAll(archived);
  await api.undoSender(address);
}

const emails = (count: number) => `${count} ${count === 1 ? 'email' : 'emails'}`;

/** Archives a sender's inbox mail without unsubscribing, with Undo. */
function useArchiveSender(sender: QueueSender) {
  const refresh = useRefresh();
  const label = sender.name || sender.address;
  return useMutation({
    mutationFn: () => api.archiveSender(sender.address),
    onSuccess: ({ archived }) => {
      refresh();
      toast(`Archived ${emails(archived.length)} from ${label}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void unarchiveAll(archived).then(refresh, (error: Error) => toast.error(error.message)),
        },
      });
    },
    onError: (error) => toast.error(error.message),
  });
}

/** "Archive 3": clears a sender's inbox mail and nothing else. Every listed sender has some. */
function ArchiveSenderButton({ sender, disabled }: { sender: QueueSender; disabled?: boolean }) {
  const archive = useArchiveSender(sender);
  if (sender.inInbox === 0) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={disabled || archive.isPending}
      aria-label={`Archive ${emails(sender.inInbox)} from ${sender.name || sender.address}`}
      title="Archive their mail in the inbox, without unsubscribing"
      onClick={() => archive.mutate()}
    >
      <Archive /> Archive {sender.inInbox}
    </Button>
  );
}

type Manual = Extract<UnsubscribeResult, { status: 'manual' }>;

/** One sender waiting for a decision. */
function QueueRow({ sender }: { sender: QueueSender }) {
  const refresh = useRefresh();
  const [manual, setManual] = useState<Manual | null>(null);
  const [usedMailto, setUsedMailto] = useState(false);
  const label = sender.name || sender.address;

  function unsubscribed(archived: string[]) {
    refresh();
    toast(
      `Unsubscribed from ${label}${archived.length > 0 ? ` and archived ${archived.length} ${archived.length === 1 ? 'email' : 'emails'}` : ''}`,
      {
        description: 'Undo puts the mail back. The request to the sender can’t be taken back.',
        action: {
          label: 'Undo',
          onClick: () =>
            void undoUnsubscribe(sender.address, archived).then(refresh, (error: Error) =>
              toast.error(error.message),
            ),
        },
      },
    );
  }

  const unsubscribe = useMutation({
    mutationFn: () => api.unsubscribe(sender.address),
    onSuccess: (result) => {
      if (result.status === 'unsubscribed') unsubscribed(result.archived);
      else setManual(result);
    },
    onError: (error) => toast.error(error.message),
  });
  const done = useMutation({
    mutationFn: (method: 'link' | 'mailto') => api.unsubscribeDone(sender.address, method),
    onSuccess: (result) => unsubscribed(result.archived),
    onError: (error) => toast.error(error.message),
  });
  const keep = useMutation({
    mutationFn: () => api.keepSender(sender.address),
    onSuccess: () => {
      refresh();
      toast(`Keeping ${label}`, {
        action: { label: 'Undo', onClick: () => void api.undoSender(sender.address).then(refresh) },
      });
    },
    onError: (error) => toast.error(error.message),
  });
  const snooze = useMutation({
    mutationFn: () => api.snoozeSender(sender.address),
    onSuccess: (result) => {
      refresh();
      toast(`Snoozed ${label} until ${shortDate(result.snoozedUntil)}`, {
        action: { label: 'Undo', onClick: () => void api.undoSender(sender.address).then(refresh) },
      });
    },
    onError: (error) => toast.error(error.message),
  });

  const share = sender.total > 0 ? Math.round((sender.unread / sender.total) * 100) : 0;
  const busy = unsubscribe.isPending || done.isPending || keep.isPending || snooze.isPending;
  const mailtoHref =
    manual?.mailto &&
    `mailto:${manual.mailto.address}?subject=${encodeURIComponent(manual.mailto.subject)}${
      manual.mailto.body ? `&body=${encodeURIComponent(manual.mailto.body)}` : ''
    }`;

  return (
    <li className="space-y-2 px-4 py-3" aria-label={label}>
      <div className="flex items-start gap-3">
        <SenderName sender={sender} />
        <span className="ml-auto shrink-0 text-right text-xs text-muted-foreground tabular-nums">
          {sender.total} emails · {share}% unread
        </span>
      </div>
      <p className="truncate text-sm text-muted-foreground">Latest: {sender.newestSubject}</p>

      {manual ? (
        <div className="space-y-2 rounded-md bg-muted/60 p-3 text-sm">
          {manual.reason && (
            <p className="flex gap-2 text-warning">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 break-words">{manual.reason}</span>
            </p>
          )}
          {manual.blockedHost && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyBlockedHost(manual.blockedHost!)}
            >
              <Copy /> Copy the blocked address
            </Button>
          )}
          <p>
            {manual.link && manual.mailto
              ? 'Unsubscribe on their page, or send them the unsubscribe email.'
              : manual.link
                ? 'Unsubscribe on their page.'
                : 'Send them the unsubscribe email from your mail app.'}{' '}
            Then come back and tap “I’ve unsubscribed.”
          </p>
          <div className="flex flex-wrap gap-2">
            {manual.link && (
              <Button variant="outline" size="sm" asChild>
                <a
                  href={manual.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  onClick={() => setUsedMailto(false)}
                >
                  <ExternalLink /> Open the unsubscribe page
                </a>
              </Button>
            )}
            {mailtoHref && (
              <Button variant="outline" size="sm" asChild>
                <a href={mailtoHref} onClick={() => setUsedMailto(true)}>
                  <Mail /> Write the unsubscribe email
                </a>
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => done.mutate(usedMailto || !manual.link ? 'mailto' : 'link')}
            >
              I’ve unsubscribed
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setManual(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => unsubscribe.mutate()}>
            <MailX /> {unsubscribe.isPending ? 'Unsubscribing…' : 'Unsubscribe'}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => keep.mutate()}>
            Keep
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => snooze.mutate()}>
            Snooze 30 days
          </Button>
          <ArchiveSenderButton sender={sender} disabled={busy} />
        </div>
      )}
    </li>
  );
}

/** A sender that kept sending more than 10 days after you unsubscribed. */
function StillSendingRow({ sender }: { sender: DecidedSender }) {
  const refresh = useRefresh();
  const label = sender.name || sender.address;
  const rule = useMutation({
    mutationFn: (category: Category) => api.addSenderRule(sender.address, category),
    onSuccess: (result, category) => {
      refresh();
      toast(
        `Mail from ${label} now goes to ${CATEGORY_NAMES[category]}.${
          result.moved > 0 ? ` ${result.moved} moved.` : ''
        }`,
      );
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <li className="space-y-2 px-4 py-3" aria-label={label}>
      <SenderName sender={sender} />
      <p className="text-sm text-muted-foreground">
        Still sending after you unsubscribed on {shortDate(sender.decidedAt)}. To stop it for good,
        open one of their emails in Gmail and choose Block, or filter them there. Or sort their mail
        here, so it lands in Today’s batch to clear:
      </p>
      <MoveToSelect label={`Sort mail from ${label} into`} onChange={(c) => c && rule.mutate(c)} />
    </li>
  );
}

function decisionText(sender: DecidedSender): string {
  switch (sender.status) {
    case 'unsubscribed':
      return `Unsubscribed ${sender.method === 'one-click' ? 'by one-click ' : ''}on ${shortDate(sender.decidedAt)}`;
    case 'kept':
      return 'Kept';
    case 'snoozed':
      return sender.snoozedUntil ? `Snoozed until ${shortDate(sender.snoozedUntil)}` : 'Snoozed';
    default:
      return 'Still sending';
  }
}

function Decided({ senders }: { senders: DecidedSender[] }) {
  const refresh = useRefresh();
  const undo = useMutation({
    mutationFn: api.undoSender,
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });
  return (
    <details className="group">
      <summary className="cursor-pointer px-4 text-sm font-semibold">
        Already decided{' '}
        <span className="font-normal text-muted-foreground tabular-nums">{senders.length}</span>
      </summary>
      <ul className={cn(card, 'mt-2 divide-y')}>
        {senders.map((sender) => (
          <li key={sender.address} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{sender.name || sender.address}</div>
              <div className="truncate text-xs text-muted-foreground">{decisionText(sender)}</div>
            </div>
            <ArchiveSenderButton sender={sender} />
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Put ${sender.name || sender.address} back in the queue`}
              onClick={() => undo.mutate(sender.address)}
            >
              Undo
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Senders to unsubscribe from, built from the last 90 days of your inbox. */
export function UnsubscribePage() {
  const result = useQuery<UnsubscribeQueue>({
    queryKey: ['unsubscribe'],
    queryFn: api.unsubscribeQueue,
  });
  const data = result.data;

  return (
    <main className="flex-1 space-y-6 pt-4 pb-16">
      <div className="space-y-1 px-4">
        <h1 className="text-lg font-semibold">Unsubscribe</h1>
        <p className="text-sm text-muted-foreground">
          Senders with mail in your inbox, ranked by how much they sent unread in the last 90 days.
          Nothing happens until you tap. Unsubscribing archives their mail too; Archive clears it
          without unsubscribing.
        </p>
      </div>

      {result.isPending && <p className="px-4 py-8 text-center text-muted-foreground">Loading…</p>}
      {result.isError && (
        <p role="alert" className="px-4 py-8 text-center text-negative">
          {result.error.message}
        </p>
      )}

      {data && data.stillSending.length > 0 && (
        <Section title="Still sending" count={data.stillSending.length}>
          <ul className={cn(card, 'divide-y border-warning/40')}>
            {data.stillSending.map((sender) => (
              <StillSendingRow key={sender.address} sender={sender} />
            ))}
          </ul>
        </Section>
      )}

      {data &&
        (data.queue.length > 0 ? (
          <Section title="To review" count={data.queue.length}>
            <ul className={cn(card, 'divide-y')}>
              {data.queue.map((sender) => (
                <QueueRow key={sender.address} sender={sender} />
              ))}
            </ul>
          </Section>
        ) : (
          <p className="px-4 py-8 text-center text-muted-foreground">
            No senders to review. The queue fills in as mail arrives: senders appear once they’ve
            sent two or more emails with an unsubscribe option.
          </p>
        ))}

      {data && data.decided.length > 0 && <Decided senders={data.decided} />}
    </main>
  );
}
