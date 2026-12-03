import type { ReactNode } from 'react';

/** One titled group of settings. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="space-y-3 border-y bg-card p-4 sm:mx-4 sm:rounded-lg sm:border"
    >
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}
