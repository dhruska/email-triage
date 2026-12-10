/*
 * The part of Gmail's search syntax the fake Gmail understands, enough for tests and for trying
 * Ask with made-up mail: words and "quoted phrases" (matched anywhere in the sender, recipient,
 * subject or text as whole words, ignoring case), -negation, OR, parentheses (ignored), from:, to:, subject:,
 * after:, before:, newer_than:, older_than:, in:, is:read and is:unread, and label:. Anything else,
 * such as has:attachment, matches every email, so a search is never narrower than Gmail's.
 */

export interface Searchable {
  labelIds: Set<string>;
  internalDate: number;
  headers: Array<{ name: string; value: string }>;
  text?: string;
  html?: string;
}

type Test = (message: Searchable) => boolean;

const DAY = 86_400_000;

function headerText(message: Searchable, name: string) {
  return message.headers
    .filter((h) => h.name.toLowerCase() === name)
    .map((h) => h.value)
    .join(' ')
    .toLowerCase();
}

function allText(message: Searchable) {
  const body = message.text ?? (message.html ?? '').replace(/<[^>]*>/g, ' ');
  return ['from', 'to', 'cc', 'subject']
    .map((name) => headerText(message, name))
    .concat(body.toLowerCase())
    .join('\n');
}

/** Gmail's dates are YYYY/MM/DD (or with dashes); the fake reads them as UTC. */
function parseDate(value: string): number | null {
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** "7d", "2m" or "1y", in milliseconds. */
function parseAge(value: string): number | null {
  const match = /^(\d+)([dmy])$/i.exec(value);
  if (!match) return null;
  const days = { d: 1, m: 30, y: 365 }[match[2]!.toLowerCase() as 'd' | 'm' | 'y'];
  return Number(match[1]) * days * DAY;
}

const IN_LABELS: Record<string, string> = {
  inbox: 'INBOX',
  sent: 'SENT',
  drafts: 'DRAFT',
  draft: 'DRAFT',
  spam: 'SPAM',
  trash: 'TRASH',
  starred: 'STARRED',
};

function termTest(term: string, now: number): Test {
  const colon = term.indexOf(':');
  const operator = colon > 0 ? term.slice(0, colon).toLowerCase() : '';
  const value = (colon > 0 ? term.slice(colon + 1) : term).replace(/^"|"$/g, '').toLowerCase();
  switch (operator) {
    case 'from':
    case 'to':
    case 'subject':
      return (m) => headerText(m, operator).includes(value);
    case 'after':
    case 'before': {
      const date = parseDate(value);
      if (date === null) return () => true;
      return operator === 'after' ? (m) => m.internalDate >= date : (m) => m.internalDate < date;
    }
    case 'newer_than':
    case 'older_than': {
      const age = parseAge(value);
      if (age === null) return () => true;
      return operator === 'newer_than'
        ? (m) => m.internalDate >= now - age
        : (m) => m.internalDate < now - age;
    }
    case 'in':
      if (value === 'anywhere') return () => true;
      return IN_LABELS[value] ? (m) => m.labelIds.has(IN_LABELS[value]!) : () => true;
    case 'is':
      if (value === 'unread') return (m) => m.labelIds.has('UNREAD');
      if (value === 'read') return (m) => !m.labelIds.has('UNREAD');
      return IN_LABELS[value] ? (m) => m.labelIds.has(IN_LABELS[value]!) : () => true;
    case 'label':
      return (m) => [...m.labelIds].some((label) => label.toLowerCase() === value);
    case '': {
      // Gmail matches whole words, so "roof" doesn't find "roofing".
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const word = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u');
      return (m) => word.test(allText(m));
    }
    default:
      return () => true;
  }
}

/** Splits a query into terms, keeping "quoted phrases" and operator:"quoted values" whole. */
function tokens(query: string): string[] {
  return query.replace(/[()]/g, ' ').match(/-?(?:[\w.]+:)?"[^"]*"|\S+/g) ?? [];
}

/**
 * Builds a test for a Gmail query. Terms are joined by AND; OR joins the terms either side of it,
 * binding tighter than AND, as in Gmail.
 */
export function gmailQuery(query: string, now = Date.now()): Test {
  const groups: Test[][] = [];
  let joinNext = false;
  for (const token of tokens(query)) {
    if (token === 'OR') {
      joinNext = groups.length > 0;
      continue;
    }
    const negated = token.startsWith('-') && token.length > 1;
    const positive = termTest(negated ? token.slice(1) : token, now);
    const test: Test = negated ? (m) => !positive(m) : positive;
    if (joinNext) groups[groups.length - 1]!.push(test);
    else groups.push([test]);
    joinNext = false;
  }
  return (message) => groups.every((either) => either.some((test) => test(message)));
}
