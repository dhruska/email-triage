import { api, type AlertReason, type MessageSummary, type Today } from '@/api';
import { MessagePreview } from '@/components/MessagePreview';
import { Button } from '@/components/ui/button';
import { CATEGORY_NAMES } from '@/lib/categories';
import { dueLabel, shortTime } from '@/lib/time';
import { groupConversations, type Conversation } from '@/lib/conversations';
import { useArchive } from '@/lib/useArchive';
import { useKeep } from '@/lib/useKeep';
import { cn } from '@/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, BellOff, BellRing, Bookmark, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { toast } from 'sonner';

/** The most emails one archive request takes; larger batches go in several. */
const ARCHIVE_LIMIT = 1000;

function Section({
  title,
  count,
  icon,
  children,
}: {
  title: string;
  count?: number;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-2">
      <h2 className="flex items-center gap-2 px-4 text-sm font-semibold">
        {icon}
        {title}
        {count !== undefined && (
          <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
        )}
      </h2>
      {children}
    </section>
  );
}

const card = 'overflow-hidden border-y bg-card sm:mx-4 sm:rounded-lg sm:border';

function reasonLabel(reason: AlertReason, message: MessageSummary): string {
  switch (reason) {
    case 'vip':
      return 'VIP';
    case 'security':
      return 'Security alert';
    case 'bill-due':
      return message.deadline ? dueLabel(message.deadline) : 'Bill due';
    case 'priority':
      return 'Priority';
    case 'recruiter-match':
      return 'Recruiter match';
  }
}

/** One email on Today: sender, subject and the model's summary, linking to the reader. */
function EmailLink({ message, children }: { message: MessageSummary; children?: ReactNode }) {
  return (
    <Link
      to={`/m/${message.id}`}
      className="block min-w-0 flex-1 outline-none focus-visible:underline"
    >
      {children}
      <div className="flex items-baseline gap-2">
        {message.unread && (
          <span
            className="size-2 shrink-0 self-center rounded-full bg-unread"
            aria-label="Unread"
          />
        )}
        <span className={cn('truncate', message.unread ? 'font-semibold' : 'font-medium')}>
          {message.fromName || message.fromAddress}
        </span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
          {shortTime(message.receivedAt)}
        </span>
      </div>
      <div className="truncate text-sm">{message.subject || '(no subject)'}</div>
      <MessagePreview message={message} />
    </Link>
  );
}

/** Clears an alert and leaves its conversation in the inbox, with Undo. */
function useClearAlert() {
  const queryClient = useQueryClient();
  const restore = useMutation({
    mutationFn: api.restoreAlerts,
    onError: (error) => toast.error(error.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['today'] }),
  });
  return useMutation({
    mutationFn: api.dismissAlerts,
    onMutate: async (ids: string[]) => {
      await queryClient.cancelQueries({ queryKey: ['today'] });
      const before = queryClient.getQueryData<Today>(['today']);
      if (before) {
        queryClient.setQueryData<Today>(['today'], {
          ...before,
          alerts: before.alerts.filter((alert) => !ids.includes(alert.id)),
        });
      }
      return { before };
    },
    onSuccess: (_result, ids) =>
      toast('Alert cleared. The email stays in your inbox.', {
        action: { label: 'Undo', onClick: () => restore.mutate(ids) },
      }),
    onError: (error, _ids, context) => {
      if (context?.before) queryClient.setQueryData(['today'], context.before);
      toast.error(error.message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['today'] }),
  });
}

function PriorityStrip({ alerts }: { alerts: Today['alerts'] }) {
  const archive = useArchive();
  const clear = useClearAlert();

  return (
    <Section
      title="Priority"
      count={alerts.length}
      icon={<BellRing className="size-4 text-warning" />}
    >
      <ul className={cn(card, 'divide-y border-warning/40')}>
        {alerts.map((alert) => (
          <li key={alert.id} className="flex items-start gap-2 px-4 py-3">
            <EmailLink message={alert}>
              <div className="mb-1 flex flex-wrap gap-1.5">
                {alert.reasons.map((reason) => (
                  <span
                    key={reason}
                    className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning"
                  >
                    {reasonLabel(reason, alert)}
                  </span>
                ))}
              </div>
            </EmailLink>
            <div className="-my-1 flex shrink-0 flex-col gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Clear the alert for “${alert.subject || '(no subject)'}”`}
                title="Clear alert, keep in inbox"
                onClick={() => clear.mutate(alert.conversationIds)}
              >
                <BellOff />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Archive “${alert.subject || '(no subject)'}”`}
                title="Clear alert and archive"
                onClick={() => archive.mutate(alert.conversationIds)}
              >
                <Archive />
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** A checkbox that can show "some ticked". */
function GroupCheckbox({
  checked,
  some,
  label,
  onChange,
}: {
  checked: boolean;
  some: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some && !checked;
  }, [some, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="size-4 shrink-0 accent-[var(--primary)]"
      aria-label={label}
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

/**
 * Bulk and automated mail to clear, one row per conversation: everything ticked to start with,
 * archived with one button. Ticking, Keep and Archive all cover a conversation's suggested emails.
 */
function SuggestedBatch({ groups }: { groups: Today['suggested'] }) {
  const archive = useArchive();
  const keep = useKeep();
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());

  // Each email of a conversation is in the same group, so grouping within a group is enough.
  const threaded = groups.map((group) => ({
    ...group,
    conversations: groupConversations(group.messages),
  }));
  const isTicked = (conversation: Conversation) =>
    conversation.ids.every((id) => !unticked.has(id));
  const all = threaded.flatMap((group) => group.conversations);
  const ticked = all.filter(isTicked);

  function tick(ids: string[], on: boolean) {
    setUnticked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  function archiveTicked() {
    const ids = ticked.flatMap((conversation) => conversation.ids);
    for (let start = 0; start < ids.length; start += ARCHIVE_LIMIT) {
      archive.mutate(ids.slice(start, start + ARCHIVE_LIMIT));
    }
    setUnticked(new Set());
  }

  return (
    <Section title="Suggested to clear" count={all.length}>
      <div className={card}>
        <ul className="divide-y">
          {threaded.map((group) => {
            const name =
              group.category === 'unsubscribed'
                ? 'From senders you unsubscribed from'
                : CATEGORY_NAMES[group.category];
            const ids = group.messages.map((m) => m.id);
            const total = group.conversations.length;
            const tickedHere = group.conversations.filter(isTicked).length;
            const isOpen = open.has(group.category);
            return (
              <li key={group.category}>
                <div className="flex items-center gap-3 px-4 py-2.5">
                  <GroupCheckbox
                    label={`Clear ${name}`}
                    checked={tickedHere === total}
                    some={tickedHere > 0}
                    onChange={(on) => tick(ids, on)}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {name}{' '}
                    <span className="text-muted-foreground tabular-nums">
                      {tickedHere === total ? total : `${tickedHere} of ${total}`}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={isOpen}
                    aria-label={`${isOpen ? 'Hide' : 'Show'} the emails in ${name}`}
                    onClick={() =>
                      setOpen((current) => {
                        const next = new Set(current);
                        if (isOpen) next.delete(group.category);
                        else next.add(group.category);
                        return next;
                      })
                    }
                  >
                    <ChevronDown className={cn('transition-transform', isOpen && 'rotate-180')} />
                  </Button>
                </div>
                {isOpen && (
                  <ul className="border-t bg-muted/40">
                    {group.conversations.map((conversation) => {
                      const subject = conversation.subject || '(no subject)';
                      const count = conversation.messages.length;
                      return (
                        <li
                          key={conversation.threadId}
                          className="flex items-center gap-3 py-2 pr-4 pl-11"
                        >
                          <input
                            type="checkbox"
                            className="size-4 shrink-0 accent-[var(--primary)]"
                            aria-label={`Clear “${subject}”`}
                            checked={isTicked(conversation)}
                            onChange={(event) => tick(conversation.ids, event.target.checked)}
                          />
                          <Link
                            to={`/m/${conversation.newest.id}`}
                            className="min-w-0 flex-1 text-sm outline-none focus-visible:underline"
                          >
                            <span className="flex items-baseline gap-1.5">
                              <span className="truncate">{subject}</span>
                              {count > 1 && (
                                <span
                                  className="shrink-0 text-xs text-muted-foreground tabular-nums"
                                  aria-label={`${count} emails`}
                                >
                                  {count}
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {conversation.senders.join(', ')} ·{' '}
                              {shortTime(conversation.newest.receivedAt)}
                            </span>
                          </Link>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Keep “${subject}” in the inbox`}
                            title="Keep in the inbox; stop suggesting it"
                            onClick={() => keep.mutate(conversation.ids)}
                          >
                            <Bookmark /> Keep
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-3 border-t px-4 py-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            Archived mail stays in Gmail’s All Mail. Keep anything you want to leave in the inbox.
          </p>
          <Button disabled={ticked.length === 0} onClick={archiveTicked}>
            <Archive /> Archive all {ticked.length}
          </Button>
        </div>
      </div>
    </Section>
  );
}

/** The home page: alerts, a link to Needs you, and mail to clear, as the inbox is right now. */
export function TodayPage() {
  const location = useLocation();
  const today = useQuery({ queryKey: ['today'], queryFn: api.today, refetchInterval: 60_000 });

  // Links from before the inbox moved, such as /?c=bills, still open the inbox.
  if (new URLSearchParams(location.search).has('c')) {
    return <Navigate to={`/inbox${location.search}`} replace />;
  }

  const data = today.data;
  const nothing =
    data &&
    data.alerts.length === 0 &&
    data.needsYou === 0 &&
    data.suggested.length === 0 &&
    data.spam === 0;

  return (
    <main className="flex-1 space-y-6 pt-4 pb-16">
      <div className="px-4">
        <h1 className="text-lg font-semibold">Today</h1>
      </div>

      {today.isPending && <p className="px-4 py-8 text-center text-muted-foreground">Loading…</p>}
      {today.isError && (
        <p role="alert" className="px-4 py-8 text-center text-negative">
          {today.error.message}
        </p>
      )}

      {data && (
        <>
          {data.alerts.length > 0 && <PriorityStrip alerts={data.alerts} />}
          {data.needsYou > 0 && (
            <p className="px-4 text-sm">
              <Link to="/inbox?c=needs_you" className="underline">
                Needs you: {data.needsYou} in your inbox
              </Link>
            </p>
          )}
          {data.suggested.length > 0 && <SuggestedBatch groups={data.suggested} />}
          {data.spam > 0 && (
            <p className="px-4 text-sm text-muted-foreground">
              {data.spam === 1 ? '1 email looks' : `${data.spam} emails look`} like spam.{' '}
              <Link to="/inbox?c=spam" className="text-foreground underline">
                Review in the inbox
              </Link>
              , then archive or mark them as spam in Gmail.
            </p>
          )}
          {nothing && (
            <p className="px-4 py-12 text-center text-muted-foreground">
              All clear: nothing needs you and nothing to clear.
            </p>
          )}
        </>
      )}
    </main>
  );
}
