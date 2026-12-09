import type { gmail_v1 } from '@googleapis/gmail';
import { parseAddress } from './headers.js';

/** An email as shown in the reader. Fetched live from Gmail and never stored. */
export interface MessageContent {
  id: string;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: string;
  receivedAt: string;
  /**
   * Its Message-ID header without the angle brackets, which mail apps use to find it, as in
   * Apple Mail's message: links. Null when the email has none.
   */
  messageId: string | null;
  /** The HTML version if there is one; shown in a sandboxed frame. */
  html: string | null;
  /** The plain-text version, used when there's no HTML. */
  text: string | null;
  /** Images embedded in the email itself (cid:), which aren't shown yet. */
  hasEmbeddedImages: boolean;
  attachments: Array<{ filename: string; size: number }>;
}

type Part = gmail_v1.Schema$MessagePart;

function headerOf(part: Part | undefined, name: string): string {
  return part?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
}

/** Character sets that senders often name by mistake for text that is really UTF-8. */
const WESTERN = /^(iso-8859-1|latin1|us-ascii|ascii|windows-1252|cp1252)$/i;

/**
 * Decodes a part's body in its declared character set, falling back to UTF-8. Some senders label
 * UTF-8 text as Latin-1, which turns "–" into "â€“"; when a Western charset is declared but the
 * bytes are valid UTF-8 with characters beyond ASCII, they're read as UTF-8, as Gmail does. Real
 * Latin-1 text with accented letters is almost never valid UTF-8, so it still decodes as declared.
 */
function decodeBody(part: Part): string {
  const data = Buffer.from(part.body?.data ?? '', 'base64url');
  const charset = /charset="?([^";\s]+)"?/i.exec(headerOf(part, 'Content-Type'))?.[1] ?? 'utf-8';
  if (WESTERN.test(charset) && data.some((byte) => byte > 0x7f)) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
      // Not UTF-8, so it really is the declared charset.
    }
  }
  try {
    return new TextDecoder(charset).decode(data);
  } catch {
    return new TextDecoder('utf-8').decode(data);
  }
}

/** Finds the HTML and plain-text bodies and lists attachments, walking nested MIME parts. */
export function readContent(message: gmail_v1.Schema$Message): MessageContent {
  let html: string | null = null;
  let text: string | null = null;
  let hasEmbeddedImages = false;
  const attachments: MessageContent['attachments'] = [];

  const walk = (part: Part) => {
    const type = (part.mimeType ?? '').toLowerCase();
    const disposition = headerOf(part, 'Content-Disposition').toLowerCase();
    if (part.filename) {
      if (headerOf(part, 'Content-ID') && !disposition.startsWith('attachment')) {
        hasEmbeddedImages = true;
      } else {
        attachments.push({ filename: part.filename, size: part.body?.size ?? 0 });
      }
    } else if (type === 'text/html' && html === null && part.body?.data) {
      html = decodeBody(part);
    } else if (type === 'text/plain' && text === null && part.body?.data) {
      text = decodeBody(part);
    }
    for (const child of part.parts ?? []) walk(child);
  };
  if (message.payload) walk(message.payload);

  const from = parseAddress(headerOf(message.payload, 'From'));
  return {
    id: message.id ?? '',
    subject: headerOf(message.payload, 'Subject'),
    fromName: from.name,
    fromAddress: from.address,
    to: headerOf(message.payload, 'To'),
    receivedAt: new Date(Number(message.internalDate ?? 0)).toISOString(),
    messageId:
      /^\s*<?([^<>\s]+@[^<>\s]+)>?\s*$/.exec(headerOf(message.payload, 'Message-ID'))?.[1] ?? null,
    html,
    text,
    hasEmbeddedImages: hasEmbeddedImages || /src\s*=\s*["']?cid:/i.test(html ?? ''),
    attachments,
  };
}
