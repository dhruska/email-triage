/*
 * RFC 8058 asks for one-click only when the email's DKIM signature is valid and covers the
 * List-Unsubscribe and List-Unsubscribe-Post headers; otherwise anyone could forge an email whose
 * "unsubscribe" link makes the app send a request for them. Gmail checks DKIM when mail arrives
 * and records the result in its own Authentication-Results header, the topmost one, from
 * mx.google.com. This reads that verdict; it never trusts results added by anyone else.
 */

/** Gmail's name for itself in Authentication-Results. */
export const GMAIL_AUTHSERV_ID = 'mx.google.com';

export interface SignedHeaders {
  fromAddress: string;
  /** Authentication-Results headers, topmost first. */
  authenticationResults: string[];
  dkimSignatures: string[];
}

export type DkimVerdict =
  | { ok: true; domain: string }
  | { ok: false; reason: 'no-gmail-result' | 'not-signed' | 'other-domain' | 'headers-not-signed' };

const squash = (value: string) => value.replace(/\s+/g, ' ').trim();

/** The domains whose DKIM signatures Gmail says passed. */
function passingDomains(result: string): string[] {
  const [authservId = '', ...entries] = squash(result).split(';');
  if (authservId.trim().toLowerCase() !== GMAIL_AUTHSERV_ID) return [];
  return entries.flatMap((entry) => {
    const text = entry.trim();
    if (!/^dkim=pass\b/i.test(text)) return [];
    const domain =
      /\bheader\.d=([^\s;]+)/i.exec(text)?.[1] ?? /\bheader\.i=[^\s@;]*@([^\s;]+)/i.exec(text)?.[1];
    return domain ? [domain.toLowerCase()] : [];
  });
}

/** A DKIM-Signature header's tags, such as d= and h=. */
function tags(signature: string): Map<string, string> {
  return new Map(
    squash(signature)
      .split(';')
      .flatMap((part) => {
        const at = part.indexOf('=');
        return at > 0 ? [[part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()]] : [];
      }) as Array<[string, string]>,
  );
}

/** The From domain is the signing domain or below it (relaxed alignment, as DMARC uses). */
const aligned = (fromDomain: string, signer: string) =>
  fromDomain === signer || fromDomain.endsWith(`.${signer}`);

export function checkOneClickSignature(headers: SignedHeaders): DkimVerdict {
  const top = headers.authenticationResults[0];
  if (!top || !squash(top).toLowerCase().startsWith(`${GMAIL_AUTHSERV_ID};`)) {
    return { ok: false, reason: 'no-gmail-result' };
  }
  const passed = passingDomains(top);
  if (passed.length === 0) return { ok: false, reason: 'not-signed' };

  const fromDomain = headers.fromAddress
    .slice(headers.fromAddress.lastIndexOf('@') + 1)
    .toLowerCase();
  const alignedDomains = passed.filter((domain) => aligned(fromDomain, domain));
  if (alignedDomains.length === 0) return { ok: false, reason: 'other-domain' };

  for (const signature of headers.dkimSignatures) {
    const tag = tags(signature);
    const domain = tag.get('d')?.toLowerCase();
    if (!domain || !alignedDomains.includes(domain)) continue;
    const signed = new Set(
      (tag.get('h') ?? '').split(':').map((name) => name.trim().toLowerCase()),
    );
    if (signed.has('list-unsubscribe') && signed.has('list-unsubscribe-post')) {
      return { ok: true, domain };
    }
  }
  return { ok: false, reason: 'headers-not-signed' };
}
