import { api } from '@/api';
import { MessageRow } from '@/components/MessageRow';
import { SenderGroups } from '@/components/SenderGroups';
import { MoveToSelect } from '@/components/MoveToSelect';
import { Button } from '@/components/ui/button';
import { CATEGORIES, CATEGORY_NAMES, type Category, type Filter } from '@/lib/categories';
import { groupConversations, type Conversation } from '@/lib/conversations';
import { groupsBySender, rememberGroupsBySender } from '@/lib/senders';
import { useArchive } from '@/lib/useArchive';
import { useKeep, useStopKeeping } from '@/lib/useKeep';
import { useSetCategory } from '@/lib/useSetCategory';
import { cn } from '@/lib/utils';
import { useQuery } from '@tanstack/react-query';
import { Archive, Bookmark, BookmarkX, Users, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

const GROUP_ORDER: Array<Category | 'unsorted'> = [
  ...CATEGORIES.filter((c) => c !== 'spam'),
  'unsorted',
  'spam',
];

function isFilter(value: string | null): value is Filter {
  return (
    value === 'all' ||
    value === 'unsorted' ||
    value === 'kept' ||
    CATEGORIES.includes(value as Category)
  );
}

/**
 * The inbox, one row per conversation, newest first, with category filters, a filter for mail you
 * kept, multi-select and swipe to archive. Selecting, keeping or archiving a conversation covers
 * all its inbox emails. Can be shown by sender instead, to clear a sender's mail at once.
 */
export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('c');
  const filter: Filter = isFilter(requested) ? requested : 'all';
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: api.inbox, refetchInterval: 30_000 });
  const archive = useArchive();
  const setCategory = useSetCategory();
  const keep = useKeep();
  const stopKeeping = useStopKeeping();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [grouped, setGrouped] = useState(groupsBySender);

  const everything = useMemo(() => groupConversations(inbox.data?.messages ?? []), [inbox.data]);
  // Newest first by each conversation's latest email: everything, kept mail, or one category.
  const conversations = everything.filter(
    (conversation) =>
      filter === 'all' ||
      (filter === 'kept' ? conversation.kept : (conversation.category ?? 'unsorted') === filter),
  );
  const keptCount = everything.filter((conversation) => conversation.kept).length;

  const listName =
    filter === 'all' ? 'All mail' : filter === 'kept' ? 'Kept' : CATEGORY_NAMES[filter];
  const counts = inbox.data?.counts ?? {};
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const isChosen = (conversation: Conversation) => conversation.ids.every((id) => selected.has(id));
  const chosenConversations = conversations.filter(isChosen);
  const chosen = chosenConversations.flatMap((conversation) => conversation.ids);

  function toggle(ids: string[], on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  /** Keeps what's chosen, or stops keeping it when all of it is kept already. */
  const allKept = chosenConversations.length > 0 && chosenConversations.every((c) => c.kept);
  function keepChosen() {
    if (allKept) stopKeeping.mutate(chosen);
    else keep.mutate(chosen);
    setSelected(new Set());
  }

  function archiveIds(ids: string[]) {
    archive.mutate(ids);
    toggle(ids, false);
  }

  const chips: Array<{ value: Filter; name: string; count: number }> = [
    { value: 'all', name: 'All', count: total },
    ...GROUP_ORDER.filter((key) => (counts[key] ?? 0) > 0 || key === filter).map((key) => ({
      value: key,
      name: CATEGORY_NAMES[key],
      count: counts[key] ?? 0,
    })),
    ...(keptCount > 0 || filter === 'kept'
      ? [{ value: 'kept' as const, name: 'Kept', count: keptCount }]
      : []),
  ];

  const groupToggle = (
    <Button
      size="sm"
      variant={grouped ? 'default' : 'outline'}
      className="ml-auto"
      aria-pressed={grouped}
      onClick={() => {
        rememberGroupsBySender(!grouped);
        setGrouped(!grouped);
        setSelected(new Set());
      }}
    >
      <Users /> Group by sender
    </Button>
  );

  return (
    <main className="flex-1 pb-24">
      <nav
        aria-label="Categories"
        className="flex gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none]"
      >
        {chips.map((chip) => (
          <button
            key={chip.value}
            type="button"
            aria-pressed={filter === chip.value}
            onClick={() =>
              setParams(chip.value === 'all' ? {} : { c: chip.value }, { replace: true })
            }
            className={cn(
              'shrink-0 rounded-full border px-3 py-1 text-sm whitespace-nowrap',
              filter === chip.value
                ? 'border-primary bg-primary text-primary-foreground'
                : 'bg-card hover:bg-muted',
            )}
          >
            {chip.name} <span className="tabular-nums opacity-80">{chip.count}</span>
          </button>
        ))}
      </nav>

      {filter === 'recruiter' && (
        <p className="px-4 pb-3 text-sm text-muted-foreground">
          See every recruiter message, including archived ones, in the{' '}
          <Link to="/recruiters" className="text-foreground underline">
            recruiter log
          </Link>
          .
        </p>
      )}

      {grouped && (
        <SenderGroups key={filter} filter={filter} listName={listName} toggle={groupToggle} />
      )}

      {!grouped && inbox.isPending && (
        <p className="px-4 py-8 text-center text-muted-foreground">Loading…</p>
      )}
      {!grouped && inbox.isError && (
        <p role="alert" className="px-4 py-8 text-center text-negative">
          {inbox.error.message}
        </p>
      )}
      {!grouped && inbox.data && conversations.length === 0 && (
        <p className="px-4 py-16 text-center text-muted-foreground">
          {filter === 'all' ? 'Your inbox is empty.' : 'Nothing here.'}
        </p>
      )}

      {!grouped && conversations.length > 0 && (
        <section aria-label={listName} className="mb-4">
          <div className="flex items-center gap-3 px-4 pb-1.5">
            <input
              type="checkbox"
              className="size-4 accent-[var(--primary)]"
              aria-label={`Select all in ${listName}`}
              checked={conversations.every(isChosen)}
              onChange={(event) =>
                toggle(
                  conversations.flatMap((c) => c.ids),
                  event.target.checked,
                )
              }
            />
            <h2 className="text-sm font-semibold">
              {listName}{' '}
              <span className="font-normal text-muted-foreground tabular-nums">
                {conversations.length}
              </span>
            </h2>
            {groupToggle}
          </div>
          <ul className="overflow-hidden border-y bg-card sm:mx-4 sm:rounded-lg sm:border">
            {conversations.map((conversation) => (
              <MessageRow
                key={conversation.threadId}
                conversation={conversation}
                showCategory={filter === 'all' || filter === 'kept'}
                selected={isChosen(conversation)}
                onSelect={(on) => toggle(conversation.ids, on)}
                onArchive={() => archiveIds(conversation.ids)}
                onAccept={(category) =>
                  setCategory.mutate({ ids: conversation.ids, category, learn: false })
                }
              />
            ))}
          </ul>
        </section>
      )}

      {!grouped && chosen.length > 0 && (
        <div
          role="toolbar"
          aria-label="Selected mail"
          className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
        >
          <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-2.5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Clear selection"
              onClick={() => setSelected(new Set())}
            >
              <X />
            </Button>
            <span className="text-sm whitespace-nowrap tabular-nums">
              {chosenConversations.length} selected
            </span>
            <MoveToSelect
              className="ml-auto min-w-0 flex-1 sm:flex-none"
              onChange={(category) => {
                setCategory.mutate({ ids: chosen, category });
                setSelected(new Set());
              }}
            />
            {/* On a phone the buttons show icons only; their names stay for screen readers. */}
            <Button variant="outline" onClick={keepChosen}>
              {allKept ? <BookmarkX /> : <Bookmark />}
              <span className="max-sm:sr-only">{allKept ? 'Stop keeping' : 'Keep'}</span>
            </Button>
            <Button onClick={() => archiveIds(chosen)}>
              <Archive />
              <span className="max-sm:sr-only">Archive</span> {chosenConversations.length}
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}
