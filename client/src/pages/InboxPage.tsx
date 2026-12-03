import { api } from '@/api';
import { MessageRow } from '@/components/MessageRow';
import { MoveToSelect } from '@/components/MoveToSelect';
import { Button } from '@/components/ui/button';
import { CATEGORIES, CATEGORY_NAMES, type Category, type Filter } from '@/lib/categories';
import { groupConversations, type Conversation } from '@/lib/conversations';
import { useArchive } from '@/lib/useArchive';
import { useSetCategory } from '@/lib/useSetCategory';
import { cn } from '@/lib/utils';
import { useQuery } from '@tanstack/react-query';
import { Archive, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

const GROUP_ORDER: Array<Category | 'unsorted'> = [
  ...CATEGORIES.filter((c) => c !== 'spam'),
  'unsorted',
  'spam',
];

function isFilter(value: string | null): value is Filter {
  return value === 'all' || value === 'unsorted' || CATEGORIES.includes(value as Category);
}

/**
 * The inbox, one row per conversation, grouped by category, with filters, multi-select and swipe
 * to archive. Selecting or archiving a conversation covers all its inbox emails.
 */
export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('c');
  const filter: Filter = isFilter(requested) ? requested : 'all';
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: api.inbox, refetchInterval: 30_000 });
  const archive = useArchive();
  const setCategory = useSetCategory();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const groups = useMemo(() => {
    const byKey = new Map<Category | 'unsorted', Conversation[]>();
    for (const conversation of groupConversations(inbox.data?.messages ?? [])) {
      const key = conversation.category ?? 'unsorted';
      if (filter !== 'all' && key !== filter) continue;
      byKey.set(key, [...(byKey.get(key) ?? []), conversation]);
    }
    return GROUP_ORDER.flatMap((key) =>
      byKey.has(key) ? [{ key, conversations: byKey.get(key)! }] : [],
    );
  }, [inbox.data, filter]);

  const counts = inbox.data?.counts ?? {};
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const isChosen = (conversation: Conversation) => conversation.ids.every((id) => selected.has(id));
  const chosenConversations = groups.flatMap((group) => group.conversations.filter(isChosen));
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
  ];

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

      {inbox.isPending && <p className="px-4 py-8 text-center text-muted-foreground">Loading…</p>}
      {inbox.isError && (
        <p role="alert" className="px-4 py-8 text-center text-negative">
          {inbox.error.message}
        </p>
      )}
      {inbox.data && groups.length === 0 && (
        <p className="px-4 py-16 text-center text-muted-foreground">
          {filter === 'all' ? 'Your inbox is empty.' : 'Nothing here.'}
        </p>
      )}

      {groups.map((group) => {
        const ids = group.conversations.flatMap((c) => c.ids);
        const allChosen = group.conversations.every(isChosen);
        const name = CATEGORY_NAMES[group.key];
        return (
          <section key={group.key} aria-label={name} className="mb-4">
            <div className="flex items-center gap-3 px-4 pb-1.5">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                aria-label={`Select all in ${name}`}
                checked={allChosen}
                onChange={(event) => toggle(ids, event.target.checked)}
              />
              <h2 className="text-sm font-semibold">
                {name}{' '}
                <span className="font-normal text-muted-foreground tabular-nums">
                  {group.conversations.length}
                </span>
              </h2>
            </div>
            <ul className="overflow-hidden border-y bg-card sm:mx-4 sm:rounded-lg sm:border">
              {group.conversations.map((conversation) => (
                <MessageRow
                  key={conversation.threadId}
                  conversation={conversation}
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
        );
      })}

      {chosen.length > 0 && (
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
            <span className="text-sm tabular-nums">{chosenConversations.length} selected</span>
            <MoveToSelect
              className="ml-auto"
              onChange={(category) => {
                setCategory.mutate({ ids: chosen, category });
                setSelected(new Set());
              }}
            />
            <Button onClick={() => archiveIds(chosen)}>
              <Archive /> Archive {chosenConversations.length}
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}
