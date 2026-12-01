import { convert } from 'html-to-text';
import type { MessageContent } from '../gmail/content.js';

/*
 * Turns a fetched email into the short plain text the local model reads: the newest message only,
 * without quoted replies, signatures, images or link addresses, cut to about 4,000 characters.
 * The result is used once and discarded; it's never stored or logged.
 */

export const MAX_BODY_CHARS = 4_000;

/** What the model is given for one email. */
export interface EmailForModel {
  fromName: string;
  fromAddress: string;
  subject: string;
  /** When Gmail received it, as an ISO date and time. */
  receivedAt: string;
  body: string;
}

function htmlToText(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' },
      { selector: 'style', format: 'skip' },
      { selector: 'script', format: 'skip' },
      { selector: 'head', format: 'skip' },
      // Earlier messages in the thread, quoted below a reply, and signatures.
      { selector: 'blockquote', format: 'skip' },
      { selector: '.gmail_quote', format: 'skip' },
      { selector: '.gmail_signature', format: 'skip' },
      { selector: '#appendonsend', format: 'skip' },
      { selector: '#divRplyFwdMsg', format: 'skip' },
      // Headings and table cells stay as plain lines, without capitals or table layout.
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
      { selector: 'h3', options: { uppercase: false } },
      { selector: 'h4', options: { uppercase: false } },
      { selector: 'h5', options: { uppercase: false } },
      { selector: 'h6', options: { uppercase: false } },
      { selector: 'table', format: 'block' },
      // Each table row becomes one line, its cells separated by spaces.
      { selector: 'tr', format: 'block', options: { leadingLineBreaks: 1, trailingLineBreaks: 1 } },
      { selector: 'th', format: 'inlineSurround', options: { prefix: '', suffix: ' ' } },
      { selector: 'td', format: 'inlineSurround', options: { prefix: '', suffix: ' ' } },
    ],
  });
}

// Where a reply's quoted history starts, in the forms the common mail apps write it.
const QUOTE_STARTS = [
  /^On\b[^\n]{0,300}?\bwrote:[ \t]*$/m,
  /^On\b[^\n]{0,200}\n[^\n]{0,200}\bwrote:[ \t]*$/m,
  /^-{2,}\s*Original Message\s*-{2,}/im,
  /^-{2,}\s*Forwarded message\s*-{2,}/im,
  /^From:[^\n]*\n(?:[^\n]*\n){0,3}?(Sent|Date):/m,
  /^_{10,}\s*$/m,
];

/** Drops quoted history, `>` lines and a `-- ` signature from plain text. */
export function stripQuotesAndSignature(text: string): string {
  let result = text;
  for (const pattern of QUOTE_STARTS) {
    const match = pattern.exec(result);
    // A quote marker in the first line or two is the whole message being forwarded; keep that.
    if (match && match.index > 40) result = result.slice(0, match.index);
  }
  const signature = /^-- ?$/m.exec(result);
  if (signature) result = result.slice(0, signature.index);
  return result
    .split('\n')
    .filter((line) => !/^\s*>/.test(line))
    .join('\n');
}

/** Invisible characters newsletters use to pad the inbox preview. Combining marks are listed
 * as alternatives, since they can't sit in a character class without misleading the reader. */
const INVISIBLE =
  /[\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]|\u034f|\u17b4|\u17b5/g;

/** Cleans up whitespace, invisible padding and link addresses. */
export function tidy(text: string): string {
  return text
    .replace(INVISIBLE, '')
    .replace(/\u00a0/g, ' ')
    .replace(/\bhttps?:\/\/\S+/gi, '[link]')
    .replace(/(\[link\]\s*){2,}/g, '[link] ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Cuts text to a length at a word boundary. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const space = slice.lastIndexOf(' ');
  return `${space > max * 0.5 ? slice.slice(0, space) : slice}…`;
}

/** The text of an email the model reads. Prefers the HTML version, as Gmail shows it. */
export function emailForModel(content: MessageContent, maxChars = MAX_BODY_CHARS): EmailForModel {
  const raw = content.html ? htmlToText(content.html) : (content.text ?? '');
  return {
    fromName: content.fromName,
    fromAddress: content.fromAddress,
    subject: content.subject,
    receivedAt: content.receivedAt,
    body: cut(tidy(stripQuotesAndSignature(raw.replace(/\r\n?/g, '\n'))), maxChars),
  };
}
