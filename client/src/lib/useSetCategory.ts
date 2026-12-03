import { api, type Inbox } from '@/api';
import { LearnPrompt } from '@/components/LearnPrompt';
import type { Category } from '@/lib/categories';
import { CATEGORY_NAMES } from '@/lib/categories';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createElement } from 'react';
import { toast } from 'sonner';
import { conversationCount } from './conversations';
import { refreshMail } from './useArchive';

interface Move {
  ids: string[];
  category: Category | null;
  /** False to skip offering to learn, as when accepting the model's guess. */
  learn?: boolean;
}

/**
 * Puts mail in a category by hand, with the rest of its conversation. Rules and the model leave it
 * there from then on. When the moved mail is all from one sender, it offers to do the same next
 * time (unless `learn` is false, as when accepting the model's own guess).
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
              onChanged: () => refreshMail(queryClient),
            }),
          { duration: 15_000 },
        );
        return;
      }
      const where = CATEGORY_NAMES[category ?? 'unsorted'];
      const count = conversationCount(ids, queryClient.getQueryData<Inbox>(['inbox'])?.messages);
      toast(count === 1 ? `Moved to ${where}` : `Moved ${count} to ${where}`);
    },
    onError: (error, _variables, context) => {
      if (context?.before) queryClient.setQueryData(['inbox'], context.before);
      toast.error(error.message);
    },
    onSettled: () => refreshMail(queryClient),
  });
}
