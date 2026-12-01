import type { Category } from '@/lib/categories';
import { CATEGORIES, CATEGORY_NAMES } from '@/lib/categories';
import { cn } from '@/lib/utils';

interface Props {
  value?: Category | null;
  onChange: (category: Category | null) => void;
  label?: string;
  className?: string;
}

/** Chooses a category by hand, or Unsorted. */
export function MoveToSelect({ value, onChange, label = 'Move to', className }: Props) {
  return (
    <select
      aria-label={label}
      className={cn(
        'h-9 rounded-md border border-input bg-card px-2 text-sm max-md:h-10',
        className,
      )}
      value={value === undefined ? '' : (value ?? 'unsorted')}
      onChange={(event) => {
        const next = event.target.value;
        if (next === '') return;
        onChange(next === 'unsorted' ? null : (next as Category));
      }}
    >
      {value === undefined && <option value="">{label}…</option>}
      {CATEGORIES.map((category) => (
        <option key={category} value={category}>
          {CATEGORY_NAMES[category]}
        </option>
      ))}
      <option value="unsorted">{CATEGORY_NAMES.unsorted}</option>
    </select>
  );
}
