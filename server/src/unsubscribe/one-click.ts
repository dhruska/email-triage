import { lookup as dnsLookup } from 'node:dns/promises';
import https, { type RequestOptions } from 'node:https';
import type { LookupFunction } from 'node:net';
import { BlockList, isIP } from 'node:net';

/*
 * The only code that sends a request to an address taken from an email: RFC 8058's one-click
 * unsubscribe, a POST with the body "List-Unsubscribe=One-Click". It never sends mail. Because the
 * address comes from an email, it's treated as hostile:
 *
 * - HTTPS on port 443 only, with no user name or password in the link.
 * - The host must resolve only to public internet addresses: nothing on this Mac, the home
 *   network, Tailscale, link-local or other reserved ranges.
 * - The connection goes to the address that was checked, so a second DNS answer can't swap in a
 *   private one (DNS rebinding).
 * - No redirects are followed, no cookies are sent, the reply's body is ignored, and it gives up
 *   after 10 seconds.
 *
 * src/repo-guards.test.ts checks that nothing else makes such requests. See CLAUDE.md.
 */

export type OneClickProblem =
  | 'not-https'
  | 'private-address'
  | 'dns-blocked'
  | 'not-found'
  | 'timeout'
  | 'refused'
  | 'rejected';

/** A one-click request that didn't go through; the app shows the link instead. */
export class OneClickError extends Error {
  constructor(
    message: string,
    readonly problem: OneClickProblem,
    /** The website a DNS filter blocked, for the user to allow there. */
    readonly blockedHost: string | null = null,
  ) {
    super(message);
    this.name = 'OneClickError';
  }
}

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // shared address space, used by Tailscale
  ['127.0.0.0', 8], // this Mac
  ['169.254.0.0', 16], // link-local, including cloud metadata services
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // old 6to4 relays
  ['192.168.0.0', 16], // private, including most home networks
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and broadcast
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // this Mac
  ['64:ff9b::', 96], // NAT64, which can reach IPv4 private ranges
  ['64:ff9b:1::', 48], // local NAT64
  ['100::', 64], // discard
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4, which embeds IPv4 addresses
  ['fc00::', 7], // unique local, including Tailscale's
  ['fe80::', 10], // link-local
  ['fec0::', 10], // old site-local
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** Whether an IP address is on the public internet, and so safe to send a request to. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !blocked.check(address, 'ipv4');
  if (version !== 6) return false;
  // IPv4 written as IPv6 (::ffff:10.0.0.1, or ::10.0.0.1) is checked as the IPv4 address.
  const embedded = /^(?:::ffff:(?:0:)?|::)(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (embedded) return isPublicAddress(embedded);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (mappedHex) {
    const high = parseInt(mappedHex[1]!, 16);
    const low = parseInt(mappedHex[2]!, 16);
    return isPublicAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  return !blocked.check(address, 'ipv6');
}

/** 0.0.0.0 or ::, which isn't a real destination: it's how DNS filters answer for a blocked site. */
function isUnspecified(address: string): boolean {
  return ['0.0.0.0', '::', '::ffff:0.0.0.0', '::ffff:0:0'].includes(address.toLowerCase());
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type Resolve = (hostname: string) => Promise<ResolvedAddress[]>;

const systemResolve: Resolve = async (hostname) =>
  (await dnsLookup(hostname, { all: true, verbatim: true })).map(({ address, family }) => ({
    address,
    family: family === 6 ? 6 : 4,
  }));

/** Checks the link itself: HTTPS, the standard port, and no user name or password. */
export function checkLink(link: string): URL {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new OneClickError('The unsubscribe link isn’t a web address.', 'not-https');
  }
  if (url.protocol !== 'https:' || (url.port !== '' && url.port !== '443')) {
    throw new OneClickError('The unsubscribe link isn’t a secure (HTTPS) address.', 'not-https');
  }
  if (url.username || url.password) {
    throw new OneClickError(
      'The unsubscribe link includes a sign-in, so it isn’t used.',
      'not-https',
    );
  }
  return url;
}

/** Looks up the host and returns one address to connect to, if every address is public. */
export async function resolvePublic(hostname: string, resolve: Resolve = systemResolve) {
  const bare = hostname.replace(/^\[|\]$/g, '');
  let addresses: ResolvedAddress[];
  if (isIP(bare)) {
    addresses = [{ address: bare, family: isIP(bare) === 6 ? 6 : 4 }];
  } else {
    try {
      addresses = await resolve(bare);
    } catch {
      addresses = [];
    }
  }
  if (addresses.length === 0) {
    throw new OneClickError('The unsubscribe link’s website couldn’t be found.', 'not-found');
  }
  // Still refused, but with a reason the user can act on. An address written in the link itself
  // never went through DNS, so it's refused as private below.
  if (!isIP(bare) && addresses.every((entry) => isUnspecified(entry.address))) {
    throw new OneClickError(
      `The DNS filter on the Mac running Email Triage blocked ${bare}. Allow it in the filter and try again, or unsubscribe yourself.`,
      'dns-blocked',
      bare,
    );
  }
  if (!addresses.every((entry) => isPublicAddress(entry.address))) {
    throw new OneClickError(
      'The unsubscribe link points to a private network address, so it isn’t used.',
      'private-address',
    );
  }
  return addresses[0]!;
}

export interface OneClickOptions {
  resolve?: Resolve;
  /** Node's https.request; tests replace it. */
  request?: typeof https.request;
  timeoutMs?: number;
}

/** Sends the one-click unsubscribe request, or throws OneClickError saying why it couldn't. */
export async function oneClickUnsubscribe(link: string, options: OneClickOptions = {}) {
  const url = checkLink(link);
  const target = await resolvePublic(url.hostname, options.resolve);
  // Looked up when called, not when loaded, so tests that intercept https.request see the call.
  const request = options.request ?? https.request;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const body = 'List-Unsubscribe=One-Click';

  // Connect to the address already checked, whatever DNS says the second time.
  const pinned: LookupFunction = (_hostname, lookupOptions, callback) => {
    if (lookupOptions.all) callback(null, [target]);
    else callback(null, target.address, target.family);
  };

  const requestOptions: RequestOptions = {
    method: 'POST',
    lookup: pinned,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': Buffer.byteLength(body),
      'user-agent': 'Email Triage one-click unsubscribe',
    },
    signal: AbortSignal.timeout(timeoutMs),
  };

  const status = await new Promise<number>((resolve, reject) => {
    const outgoing = request(url, requestOptions, (response) => {
      response.resume(); // The reply's body is never read.
      resolve(response.statusCode ?? 0);
    });
    outgoing.on('error', (error) => {
      reject(
        error.name === 'AbortError' || error.name === 'TimeoutError'
          ? new OneClickError('The unsubscribe website didn’t answer in time.', 'timeout')
          : new OneClickError('Couldn’t reach the unsubscribe website.', 'refused'),
      );
    });
    outgoing.end(body);
  });

  if (status < 200 || status >= 300) {
    throw new OneClickError(
      `The unsubscribe website answered with an error (${status}).`,
      'rejected',
    );
  }
}
