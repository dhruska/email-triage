import type { Conversation } from '@/lib/conversations';
import { cn } from '@/lib/utils';
import { shortTime } from '@/lib/time';
import { Button } from '@/components/ui/button';
import { MessagePreview } from '@/components/MessagePreview';
import type { Category } from '@/lib/categories';
import { CATEGORY_NAMES } from '@/lib/categories';
import { Archive, Check } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import { Link } from 'react-router';

/** How far, as a share of the row's width, a swipe has to go to archive. */
const SWIPE_TO_ARCHIVE = 0.35;

interface Props {
  conversation: Conversation;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onArchive: () => void;
  /** Labels the row with its category, when the list mixes categories. */
  showCategory?: boolean;
  /** Accepts the model's guess for Unsorted mail. */
  onAccept?: (category: Category) => void;
}

/**
 * One conversation in the inbox: its newest email, and how many it has. On a touch screen, swipe
 * it either way to archive the whole conversation.
 */
export function MessageRow({
  conversation,
  showCategory = false,
  selected,
  onSelect,
  onArchive,
  onAccept,
}: Props) {
  const message = conversation.newest;
  const count = conversation.messages.length;
  const subject = conversation.subject || '(no subject)';
  const guess = conversation.category === null ? message.modelCategory : null;
  const [offset, setOffset] = useState(0);
  const swipe = useRef<{ x: number; y: number; width: number; active: boolean } | null>(null);
  const swiped = useRef(false);

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch') return;
    swipe.current = {
      x: event.clientX,
      y: event.clientY,
      width: event.currentTarget.offsetWidth,
      active: false,
    };
    swiped.current = false;
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = swipe.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    // Mostly sideways movement is a swipe; mostly up and down is scrolling.
    if (!start.active && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) start.active = true;
    if (start.active) setOffset(dx);
  }

  function up() {
    const start = swipe.current;
    swipe.current = null;
    if (!start?.active) return;
    swiped.current = true;
    if (Math.abs(offset) > start.width * SWIPE_TO_ARCHIVE) onArchive();
    setOffset(0);
  }

  return (
    <li className="relative overflow-hidden border-b last:border-b-0">
      {offset !== 0 && (
        <div
          aria-hidden="true"
          className={cn(
            'absolute inset-0 flex items-center bg-primary px-5 text-primary-foreground',
            offset > 0 ? 'justify-start' : 'justify-end',
          )}
        >
          <Archive className="size-5" />
        </div>
      )}
      <div
        data-testid="message-row"
        className={cn(
          'group relative flex items-start gap-3 bg-card px-4 py-3 touch-pan-y',
          selected && 'bg-accent-soft',
          offset === 0 && 'transition-transform',
        )}
        style={{ transform: `translateX(${offset}px)` }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          swipe.current = null;
          setOffset(0);
        }}
      >
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0 accent-[var(--primary)]"
          aria-label={`Select “${subject}”`}
          checked={selected}
          onChange={(event) => onSelect(event.target.checked)}
        />
        <Link
          to={`/m/${message.id}`}
          className="min-w-0 flex-1 outline-none focus-visible:underline"
          onClick={(event) => {
            if (swiped.current) event.preventDefault();
          }}
        >
          <div className="flex items-baseline gap-2">
            {conversation.unread && (
              <span
                className="size-2 shrink-0 self-center rounded-full bg-unread"
                aria-label="Unread"
              />
            )}
            <span className={cn('truncate', conversation.unread ? 'font-semibold' : 'font-medium')}>
              {conversation.senders.join(', ')}
            </span>
            {count > 1 && (
              <span
                className="shrink-0 text-xs text-muted-foreground tabular-nums"
                aria-label={`${count} emails`}
              >
                {count}
              </span>
            )}
            {conversation.kept && (
              <span
                className={cn(
                  'shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-foreground',
                  !showCategory && 'ml-auto',
                )}
              >
                Kept
              </span>
            )}
            {showCategory && (
              <span
                className={cn(
                  'shrink-0 truncate rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground',
                  !conversation.kept && 'ml-auto',
                )}
              >
                {CATEGORY_NAMES[conversation.category ?? 'unsorted']}
              </span>
            )}
            <span
              className={cn(
                'shrink-0 text-xs text-muted-foreground tabular-nums',
                !showCategory && !conversation.kept && 'ml-auto',
              )}
            >
              {shortTime(message.receivedAt)}
            </span>
          </div>
          <div className={cn('truncate text-sm', conversation.unread && 'font-medium')}>
            {subject}
          </div>
          <MessagePreview message={message} />
        </Link>
        <button
          type="button"
          className="mt-0.5 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 max-md:hidden"
          aria-label={`Archive “${subject}”`}
          title="Archive"
          onClick={onArchive}
        >
          <Archive className="size-4" />
        </button>
      </div>
      {guess && onAccept && (
        <div className="flex items-center gap-2 bg-card px-4 pb-2.5 pl-11 text-sm">
          <span className="text-muted-foreground">
            Looks like {CATEGORY_NAMES[guess]}
            {message.confidence !== null && ` (${Math.round(message.confidence * 100)}% sure)`}
          </span>
          <Button size="sm" variant="outline" onClick={() => onAccept(guess)}>
            <Check /> Yes, {CATEGORY_NAMES[guess]}
          </Button>
        </div>
      )}
    </li>
  );
}
