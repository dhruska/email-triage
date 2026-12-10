import { describe, expect, it } from 'vitest';
import { gmailQuery, type Searchable } from './search.js';

const NOW = Date.UTC(2026, 5, 15);

function email(
  subject: string,
  options: { from?: string; text?: string; date?: string; labels?: string[] } = {},
): Searchable {
  return {
    subject,
    labelIds: new Set(options.labels ?? []),
    internalDate: Date.parse(options.date ?? '2026-06-01T12:00:00Z'),
    headers: [
      { name: 'From', value: options.from ?? 'Pat Lee <pat@acme.example>' },
      { name: 'To', value: 'you@example.com' },
      { name: 'Subject', value: subject },
    ],
    text: options.text ?? '',
  } as Searchable & { subject: string };
}

const roof = email('Your roof estimate', {
  from: 'Hale Roofing <office@roofing.example>',
  text: 'The quote for the new roof is $14,200, good for 60 days.',
  date: '2026-04-02T15:00:00Z',
});
const dentist = email('Appointment reminder', {
  from: 'Smile Dental <hello@dental.example>',
  text: 'See you Tuesday at 9:30.',
  date: '2026-06-10T15:00:00Z',
  labels: ['INBOX', 'UNREAD'],
});
const all = [roof, dentist];
const subjects = (query: string) =>
  all.filter(gmailQuery(query, NOW)).map((m) => (m as Searchable & { subject: string }).subject);

describe('the fake Gmail’s search', () => {
  it('matches words and phrases anywhere, ignoring case', () => {
    expect(subjects('ROOF')).toEqual(['Your roof estimate']);
    expect(subjects('"new roof"')).toEqual(['Your roof estimate']);
    expect(subjects('"roof new"')).toEqual([]);
    expect(subjects('roof tuesday')).toEqual([]);
  });

  it('understands from:, subject:, negation and OR', () => {
    expect(subjects('from:dental.example')).toEqual(['Appointment reminder']);
    expect(subjects('subject:estimate')).toEqual(['Your roof estimate']);
    expect(subjects('-roof')).toEqual(['Appointment reminder']);
    expect(subjects('roof OR tuesday')).toEqual(['Your roof estimate', 'Appointment reminder']);
    expect(subjects('(roof OR tuesday) -from:roofing.example')).toEqual(['Appointment reminder']);
  });

  it('understands dates, ages and labels', () => {
    expect(subjects('after:2026/05/01')).toEqual(['Appointment reminder']);
    expect(subjects('before:2026/05/01')).toEqual(['Your roof estimate']);
    expect(subjects('newer_than:30d')).toEqual(['Appointment reminder']);
    expect(subjects('older_than:2m')).toEqual(['Your roof estimate']);
    expect(subjects('in:inbox is:unread')).toEqual(['Appointment reminder']);
    expect(subjects('in:anywhere roof')).toEqual(['Your roof estimate']);
  });

  it('lets operators it doesn’t know match everything, rather than nothing', () => {
    expect(subjects('has:attachment roof')).toEqual(['Your roof estimate']);
  });
});
