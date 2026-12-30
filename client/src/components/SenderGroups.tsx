import { api, type InboxSender } from '@/api';
import { MessagePreview } from '@/components/MessagePreview';
import { Button } from '@/components/ui/button';
import { archiveAll, emails, unarchiveAll } from '@/lib/archiveEmails';
import { CATEGORY_NAMES, type Filter } from '@/lib/categories';
import { tickedIds, type Ticks } from '@/lib/senders';
import { shortTime } from '@/lib/time';
import { refreshMail } from '@/lib/useArchive';
import { cn } from '@/lib/utils';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ChevronRight, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';

const nameOf = (sender: InboxSender) => sender.name || sender.address || 'Unknown sender';

/*
 * Which senders are open and what's been unticked outlive the page, so reading an email and coming
 * back doesn't quietly tick it again. Reloading the app starts over.
 */
let remembered: { open: ReadonlySet<string>; ticks: Ticks } = { open: new Set(), ticks: new Map() };

function useRemembered() {
  const [state, setState] = useState(remembered);
  return [
    state,
    (change: (current: typeof remembered) => typeof remembered) => {
      remembered = change(remembered);
      setState(remembered);
    },
  ] as const;
}

/**
 * The inbox by sender, most emails first, to clear a sender's mail at once. Archiving covers only
 * that sender's emails in the chosen category, not other people's in the same conversations, and
 * leaves out emails you kept unless you tick them.
 */
export function SenderGroups({
  filter,
  listName,
  toggle,
}: {
  filter: Filter;
  listName: string;
  /** The "Group by sender" button, shown in the heading. */
  toggle: ReactNode;
}) {
  const queryClient = useQueryClient();
  const senders = useQuery({
    queryKey: ['inbox', 'senders', filter],
    queryFn: () => api.inboxSenders(filter),
    refetchInterval: 30_000,
  });
  const [{ open, ticks }, remember] = useRemembered();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());

  const list = senders.data?.senders ?? [];
  const selectable = list.filter((sender) => tickedIds(sender, ticks).length > 0);
  const chosenSenders = selectable.filter((sender) => chosen.has(sender.address));
  const chosenIds = chosenSenders.flatMap((sender) => tickedIds(sender, ticks));

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['inbox', 'senders'] }),
      queryClient.invalidateQueries({ queryKey: ['unsubscribe'] }),
      refreshMail(queryClient),
    ]);

  const archive = useMutation({
    mutationFn: ({ ids }: { ids: string[]; from: string }) => archiveAll(ids),
    onSuccess: ({ archived, error }, { from }) => {
      if (archived.length > 0) {
        const gone = new Set(archived);
        // Back to the usual ticks, in case Undo returns them.
        remember((current) => ({
          ...current,
          ticks: new Map([...current.ticks].filter(([id]) => !gone.has(id))),
        }));
        toast(`Archived ${emails(archived.length)} from ${from}`, {
          action: {
            label: 'Undo',
            onClick: () =>
              void unarchiveAll(archived)
                .catch((problem: Error) => toast.error(problem.message))
                .finally(() => void refresh()),
          },
        });
      }
      if (error) toast.error(error.message);
      else setChosen(new Set());
      // Buttons stay off until the list no longer shows what was archived.
      return refresh();
    },
  });

  const toggleIn = (set: ReadonlySet<string>, addresses: string[], on: boolean) => {
    const next = new Set(set);
    for (const address of addresses) {
      if (on) next.add(address);
      else next.delete(address);
    }
    return next;
  };

  if (senders.isPending) {
    return <p className="px-4 py-8 text-center text-muted-foreground">Loading…</p>;
  }
  if (senders.isError && !senders.data) {
    return (
      <p role="alert" className="px-4 py-8 text-center text-negative">
        {senders.error.message}
      </p>
    );
  }

  return (
    <section aria-label={`${listName} by sender`} className="mb-4">
      <div className="flex items-center gap-3 px-4 pb-1.5">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          aria-label={`Select all senders in ${listName}`}
          disabled={selectable.length === 0}
          checked={selectable.length > 0 && chosenSenders.length === selectable.length}
          onChange={(event) =>
            setChosen(
              toggleIn(
                chosen,
                selectable.map((sender) => sender.address),
                event.target.checked,
              ),
            )
          }
        />
        <h2 className="text-sm font-semibold">
          {listName}{' '}
          <span className="font-normal text-muted-foreground tabular-nums">
            {list.length} {list.length === 1 ? 'sender' : 'senders'}
          </span>
        </h2>
        {toggle}
      </div>

      {list.length === 0 ? (
        <p className="px-4 py-16 text-center text-muted-foreground">
          {filter === 'all' ? 'Your inbox is empty.' : 'Nothing here.'}
        </p>
      ) : (
        <ul className="overflow-hidden border-y bg-card sm:mx-4 sm:rounded-lg sm:border">
          {list.map((sender) => (
            <SenderRow
              key={sender.address}
              sender={sender}
              filter={filter}
              ticks={ticks}
              open={open.has(sender.address)}
              onOpen={(on) =>
                remember((current) => ({
                  ...current,
                  open: toggleIn(current.open, [sender.address], on),
                }))
              }
              onTick={(id, on) =>
                remember((current) => ({ ...current, ticks: new Map(current.ticks).set(id, on) }))
              }
              selected={chosen.has(sender.address)}
              onSelect={(on) => setChosen(toggleIn(chosen, [sender.address], on))}
              busy={archive.isPending}
              onArchive={(ids) => archive.mutate({ ids, from: nameOf(sender) })}
            />
          ))}
        </ul>
      )}

      {chosenSenders.length > 0 && (
        <div
          role="toolbar"
          aria-label="Selected senders"
          className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
        >
          <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-2.5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Clear selection"
              onClick={() => setChosen(new Set())}
            >
              <X />
            </Button>
            <span className="text-sm whitespace-nowrap tabular-nums">
              {chosenSenders.length} {chosenSenders.length === 1 ? 'sender' : 'senders'}
            </span>
            <Button
              className="ml-auto"
              disabled={archive.isPending}
              onClick={() =>
                archive.mutate({
                  ids: chosenIds,
                  from:
                    chosenSenders.length === 1
                      ? nameOf(chosenSenders[0]!)
                      : `${chosenSenders.length} senders`,
                })
              }
            >
              <Archive /> Archive {emails(chosenIds.length)}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function SenderRow({
  sender,
  filter,
  ticks,
  open,
  onOpen,
  onTick,
  selected,
  onSelect,
  busy,
  onArchive,
}: {
  sender: InboxSender;
  filter: Filter;
  ticks: Ticks;
  open: boolean;
  onOpen: (open: boolean) => void;
  onTick: (id: string, on: boolean) => void;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  busy: boolean;
  onArchive: (ids: string[]) => void;
}) {
  const label = nameOf(sender);
  const total = sender.ids.length + sender.keptIds.length;
  const ticked = tickedIds(sender, ticks);
  const unticked = sender.ids.filter((id) => ticks.get(id) === false).length;
  const details = [
    emails(total),
    sender.unread > 0 && `${sender.unread} unread`,
    sender.keptIds.length > 0 && `${sender.keptIds.length} kept`,
    unticked > 0 && `${unticked} unticked`,
  ].filter(Boolean);

  return (
    <li aria-label={label} className="border-b last:border-b-0">
      <div className={cn('flex items-start gap-3 px-4 py-3', selected && 'bg-accent-soft')}>
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0 accent-[var(--primary)]"
          aria-label={`Select ${label}`}
          disabled={ticked.length === 0}
          checked={selected && ticked.length > 0}
          onChange={(event) => onSelect(event.target.checked)}
        />
        <button
          type="button"
          aria-expanded={open}
          aria-label={`Emails from ${label}`}
          className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
          onClick={() => onOpen(!open)}
        >
          <ChevronRight
            className={cn(
              'mt-1 size-4 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90',
            )}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{label}</span>
            {sender.name && (
              <span className="block truncate text-xs text-muted-foreground">{sender.address}</span>
            )}
            <span className="block text-sm text-muted-foreground tabular-nums">
              {details.join(' · ')}
            </span>
            {!open && (
              <span className="block truncate text-sm text-muted-foreground">
                Latest: {sender.newestSubject || '(no subject)'}
              </span>
            )}
          </span>
        </button>
        {ticked.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            className="shrink-0"
            disabled={busy}
            aria-label={`Archive ${emails(ticked.length)} from ${label}`}
            onClick={() => onArchive(ticked)}
          >
            <Archive /> Archive {ticked.length.toLocaleString('en-US')}
          </Button>
        )}
      </div>
      {open && <SenderEmails sender={sender} filter={filter} ticks={ticks} onTick={onTick} />}
    </li>
  );
}

/** A sender's emails, each ticked if Archive covers it. */
function SenderEmails({
  sender,
  filter,
  ticks,
  onTick,
}: {
  sender: InboxSender;
  filter: Filter;
  ticks: Ticks;
  onTick: (id: string, on: boolean) => void;
}) {
  const total = sender.ids.length + sender.keptIds.length;
  const list = useQuery({
    // Fetched again whenever the sender's mail changes, so it always matches the Archive count.
    queryKey: ['inbox', 'sender', sender.address, filter, sender.newestAt, total],
    queryFn: () => api.inboxFrom(sender.address, filter),
    placeholderData: keepPreviousData,
  });
  if (list.isPending) {
    return <p className="border-t px-4 py-3 text-sm text-muted-foreground">Loading…</p>;
  }
  if (!list.data) {
    return (
      <p role="alert" className="border-t px-4 py-3 text-sm text-negative">
        {list.error?.message}
      </p>
    );
  }
  const shown = list.data.messages;
  return (
    <div className="border-t bg-muted/40">
      <ul aria-label={`Emails from ${nameOf(sender)}`}>
        {shown.map((message) => {
          const subject = message.subject || '(no subject)';
          return (
            <li key={message.id} className="flex items-start gap-3 py-2 pr-4 pl-11">
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0 accent-[var(--primary)]"
                aria-label={`Archive “${subject}”`}
                checked={ticks.get(message.id) ?? !message.kept}
                onChange={(event) => onTick(message.id, event.target.checked)}
              />
              <Link
                to={`/m/${message.id}`}
                className="min-w-0 flex-1 text-sm outline-none focus-visible:underline"
              >
                <span className="flex items-baseline gap-2">
                  <span className={cn('truncate', message.unread && 'font-semibold')}>
                    {subject}
                  </span>
                  {message.kept && (
                    <span className="ml-auto shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs">
                      Kept
                    </span>
                  )}
                  {filter === 'all' && (
                    <span
                      className={cn(
                        'shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground max-sm:hidden',
                        !message.kept && 'ml-auto',
                      )}
                    >
                      {CATEGORY_NAMES[message.category ?? 'unsorted']}
                    </span>
                  )}
                  <span
                    className={cn(
                      'shrink-0 text-xs text-muted-foreground tabular-nums',
                      !message.kept && 'max-sm:ml-auto',
                      !message.kept && filter !== 'all' && 'ml-auto',
                    )}
                  >
                    {shortTime(message.receivedAt)}
                  </span>
                </span>
                <MessagePreview message={message} />
              </Link>
            </li>
          );
        })}
      </ul>
      {total > shown.length && !list.isPlaceholderData && (
        <p className="px-4 pb-3 pl-11 text-sm text-muted-foreground">
          These are the newest {shown.length.toLocaleString('en-US')}. Archive covers the older ones
          too.
        </p>
      )}
    </div>
  );
}
