import { api } from '@/api';
import type { Category } from '@/lib/categories';
import { CATEGORY_NAMES } from '@/lib/categories';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

/** Puts mail in a category by hand. Rules leave it there from then on. */
export function useSetCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, category }: { ids: string[]; category: Category | null }) =>
      api.setCategory(ids, category),
    onSuccess: (_result, { ids, category }) => {
      const where = CATEGORY_NAMES[category ?? 'unsorted'];
      toast(ids.length === 1 ? `Moved to ${where}` : `Moved ${ids.length} to ${where}`);
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['inbox'] }),
  });
}
