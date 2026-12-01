import { api } from '@/api';
import { Button } from '@/components/ui/button';
import type { Category } from '@/lib/categories';
import { CATEGORY_NAMES } from '@/lib/categories';
import { useState } from 'react';
import { toast } from 'sonner';

/** Shared mail services, where "everyone at this domain" would mean strangers too. */
const SHARED_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'gmx.com',
  'fastmail.com',
  'hey.com',
]);

interface Props {
  toastId: string | number;
  /** The moved emails; "Learn from this email" appears only for one. */
  ids: string[];
  fromAddress: string;
  category: Category;
  /** Refreshes the inbox after a rule moves other mail. */
  onChanged: () => void;
}

/** After a move by hand: always do this for the sender, learn from the email, or neither. */
export function LearnPrompt({ toastId, ids, fromAddress, category, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const domain = fromAddress.slice(fromAddress.lastIndexOf('@') + 1).toLowerCase();
  const name = CATEGORY_NAMES[category];

  async function run(work: () => Promise<string>) {
    setBusy(true);
    try {
      const done = await work();
      toast.dismiss(toastId);
      toast(done);
      onChanged();
    } catch (error) {
      toast.dismiss(toastId);
      toast.error(error instanceof Error ? error.message : 'That didn’t work.');
    }
  }

  const rule = (match: string) =>
    run(async () => {
      const { moved } = await api.addSenderRule(match, category);
      return `Mail from ${match} will go to ${name}${moved > 0 ? `; moved ${moved} more` : ''}.`;
    });

  return (
    <div
      role="dialog"
      aria-label="Learn from this"
      className="w-[min(100vw-2rem,24rem)] rounded-lg border bg-card p-3 text-sm shadow-lg"
    >
      <p className="mb-2">
        Moved to <span className="font-medium">{name}</span>. Do the same next time?
      </p>
      <div className="flex flex-col gap-1.5">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => rule(fromAddress)}>
          <span className="truncate">Always for {fromAddress}</span>
        </Button>
        {!SHARED_DOMAINS.has(domain) && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => rule(`@${domain}`)}>
            <span className="truncate">Always for everyone at {domain}</span>
          </Button>
        )}
        {ids.length === 1 && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api.saveExample(ids[0]!);
                return 'The model will learn from this email.';
              })
            }
          >
            Learn from this email
          </Button>
        )}
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => toast.dismiss(toastId)}>
          No thanks
        </Button>
      </div>
    </div>
  );
}
