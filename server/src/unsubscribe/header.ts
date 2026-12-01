/*
 * Reads a List-Unsubscribe header (RFC 2369): angle-bracketed URIs separated by commas. Only
 * HTTPS links and mailto: addresses are kept; anything else, such as http: or javascript:, is
 * ignored. One-click (RFC 8058) also needs List-Unsubscribe-Post: List-Unsubscribe=One-Click.
 */

export interface MailtoUnsubscribe {
  address: string;
  subject: string;
  body: string;
}

export interface UnsubscribeOptions {
  /** The first HTTPS link, for one-click or to open in a browser. */
  link: string | null;
  mailto: MailtoUnsubscribe | null;
  /** The sender says a POST to `link` unsubscribes, with nothing else to do. */
  oneClick: boolean;
}

const ONE_CLICK = /^\s*List-Unsubscribe\s*=\s*One-Click\s*$/i;
const MAILBOX = /^[^\s@<>,;"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

function httpsLink(uri: string): string | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function mailto(uri: string): MailtoUnsubscribe | null {
  if (!/^mailto:/i.test(uri)) return null;
  const [target = '', query = ''] = uri.slice('mailto:'.length).split('?', 2);
  let address: string;
  let params: URLSearchParams;
  try {
    address = decodeURIComponent(target).trim();
    params = new URLSearchParams(query);
  } catch {
    return null;
  }
  if (!MAILBOX.test(address)) return null;
  return {
    address,
    subject: params.get('subject') ?? 'Unsubscribe',
    body: params.get('body') ?? '',
  };
}

export function parseUnsubscribe(header: string | null, post: string | null): UnsubscribeOptions {
  const uris = [...(header ?? '').matchAll(/<([^>]*)>/g)].map((match) => match[1]!.trim());
  const link = uris.map(httpsLink).find((value) => value !== null) ?? null;
  const address = uris.map(mailto).find((value) => value !== null) ?? null;
  return {
    link,
    mailto: address,
    oneClick: link !== null && ONE_CLICK.test(post ?? ''),
  };
}
