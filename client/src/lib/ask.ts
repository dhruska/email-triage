import type { AskStep } from '@/api';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One line of progress for a step the worker took, such as "Searched for “roof quote”: 2 found". */
export function stepLabel(step: AskStep): string {
  switch (step.kind) {
    case 'search':
      return `Searched for “${step.query}”: ${step.found === 0 ? 'nothing found' : `${step.found} found`}`;
    case 'read':
      return `Read ${count(step.count, 'email')}`;
    case 'lookup':
      return `Looked through sorted mail: ${count(step.found, 'match', 'matches')}`;
  }
}
