import { api, type Inbox } from '@/api';
import { LearnPrompt } from '@/components/LearnPrompt';
import type { Category } from '@/lib/categories';
import { CATEGORY_NAMES } from '@/lib/categories';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createElement } from 'react';
import { toast } from 'sonner';

interface Move {
  ids: string[];
  category: Category | null;
  /** False to skip offering to learn, as when accepting the model's guess. */
  learn?: boolean;
}

/**
 * Puts mail in a category by hand. Rules and the model leave it there from then on. When the
 * moved mail is all from one sender, it offers to do the same next time (unless `learn` is false,
 * as when accepting the model's own guess).
 */
export function useSetCategory() {
  const queryClient = useQueryClient();
  return useMutation<{ updated: number }, Error, Move, { before?: Inbox }>({
    mutationFn: ({ ids, category }) => api.setCategory(ids, category),
    onSuccess: (_result, { ids, category, learn = true }) => {
      const moved = queryClient
        .getQueryData<Inbox>(['inbox'])
        ?.messages.filter((m) => ids.includes(m.id));
      const senders = new Set(moved?.map((m) => m.fromAddress.toLowerCase()));
      const sender = senders.size === 1 ? [...senders][0] : undefined;
      if (learn && category && sender?.includes('@')) {
        toast.custom(
          (toastId) =>
            createElement(LearnPrompt, {
              toastId,
              ids,
              fromAddress: sender,
              category,
              onChanged: () => void queryClient.invalidateQueries({ queryKey: ['inbox'] }),
            }),
          { duration: 15_000 },
        );
        return;
      }
      const where = CATEGORY_NAMES[category ?? 'unsorted'];
      toast(ids.length === 1 ? `Moved to ${where}` : `Moved ${ids.length} to ${where}`);
    },
    onError: (error, _variables, context) => {
      if (context?.before) queryClient.setQueryData(['inbox'], context.before);
      toast.error(error.message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['inbox'] }),
  });
}
