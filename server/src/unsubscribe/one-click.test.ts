import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { google } from '../test/google.js';
import {
  checkLink,
  isPublicAddress,
  oneClickUnsubscribe,
  OneClickError,
  resolvePublic,
  type Resolve,
} from './one-click.js';

const LINK = 'https://news.example.com/unsubscribe?u=made-up';
/**
 * A public address standing in for a sender's web server. MSW answers every request, and fails
 * the test on any it doesn't expect, so nothing here reaches the internet.
 */
const resolvesTo =
  (...addresses: string[]): Resolve =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
const publicHost = resolvesTo('1.1.1.1');

describe('isPublicAddress', () => {
  it.each(['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111', '::ffff:1.1.1.1'])('allows %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });

  it.each([
    ['this Mac', '127.0.0.1'],
    ['this Mac (IPv6)', '::1'],
    ['a home network', '192.168.1.10'],
    ['a private network', '10.0.0.5'],
    ['a private network', '172.20.1.1'],
    ['Tailscale', '100.100.100.100'],
    ['Tailscale (IPv6)', 'fd7a:115c:a1e0::1'],
    ['link-local and cloud metadata', '169.254.169.254'],
    ['link-local (IPv6)', 'fe80::1'],
    ['“this network”', '0.0.0.0'],
    ['multicast', '224.0.0.1'],
    ['broadcast', '255.255.255.255'],
    ['IPv4-mapped private', '::ffff:192.168.1.10'],
    ['IPv4-mapped private, in hex', '::ffff:c0a8:010a'],
    ['IPv4-compatible loopback', '::127.0.0.1'],
    ['NAT64 of a private address', '64:ff9b::a00:5'],
    ['6to4', '2002:c0a8:010a::1'],
    ['unique local', 'fc00::1'],
    ['not an address', 'news.example.com'],
  ])('refuses %s (%s)', (_name, ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
});

describe('checkLink', () => {
  it('accepts an HTTPS link on the standard port', () => {
    expect(checkLink(LINK).hostname).toBe('news.example.com');
    expect(checkLink('https://news.example.com:443/u').hostname).toBe('news.example.com');
  });

  it.each([
    'http://news.example.com/u',
    'https://news.example.com:8443/u',
    'https://user:pass@news.example.com/u',
    'javascript:alert(1)',
    'not a link',
  ])('refuses %s', (link) => {
    expect(() => checkLink(link)).toThrow(OneClickError);
  });
});

describe('resolvePublic', () => {
  it('returns an address when every address is public', async () => {
    expect(await resolvePublic('news.example.com', resolvesTo('1.1.1.1', '8.8.8.8'))).toEqual({
      address: '1.1.1.1',
      family: 4,
    });
  });

  it('refuses a host with any private address among its answers', async () => {
    await expect(
      resolvePublic('news.example.com', resolvesTo('1.1.1.1', '10.0.0.5')),
    ).rejects.toMatchObject({ problem: 'private-address' });
  });

  it.each([
    ['0.0.0.0', ['0.0.0.0']],
    ['::', ['::']],
    ['both', ['0.0.0.0', '::']],
  ])('names the website when a DNS filter blocks it with %s', async (_name, answers) => {
    await expect(resolvePublic('news.example.com', resolvesTo(...answers))).rejects.toMatchObject({
      problem: 'dns-blocked',
      blockedHost: 'news.example.com',
      message: expect.stringContaining('blocked news.example.com'),
    });
  });

  it('doesn’t blame a DNS filter for other private addresses', async () => {
    for (const answers of [['127.0.0.1'], ['0.0.0.0', '10.0.0.5'], ['0.0.0.0', '1.1.1.1']]) {
      await expect(resolvePublic('news.example.com', resolvesTo(...answers))).rejects.toMatchObject(
        { problem: 'private-address', blockedHost: null },
      );
    }
    await expect(resolvePublic('0.0.0.0')).rejects.toMatchObject({ problem: 'private-address' });
  });

  it('refuses an address written directly in the link', async () => {
    await expect(resolvePublic('127.0.0.1')).rejects.toMatchObject({ problem: 'private-address' });
    await expect(resolvePublic('[::1]')).rejects.toMatchObject({ problem: 'private-address' });
  });

  it('says when the host can’t be found', async () => {
    await expect(resolvePublic('news.example.com', resolvesTo())).rejects.toMatchObject({
      problem: 'not-found',
    });
    const failing: Resolve = async () => {
      throw new Error('ENOTFOUND');
    };
    await expect(resolvePublic('news.example.com', failing)).rejects.toMatchObject({
      problem: 'not-found',
    });
  });
});

describe('oneClickUnsubscribe', () => {
  it('sends exactly RFC 8058’s request', async () => {
    const seen: Request[] = [];
    google.use(
      http.all(LINK, ({ request }) => {
        seen.push(request.clone());
        return new HttpResponse(null, { status: 202 });
      }),
    );
    await oneClickUnsubscribe(LINK, { resolve: publicHost });

    expect(seen).toHaveLength(1);
    const [request] = seen;
    expect(request!.method).toBe('POST');
    expect(await request!.text()).toBe('List-Unsubscribe=One-Click');
    expect(request!.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(request!.headers.get('cookie')).toBeNull();
    expect(request!.headers.get('user-agent')).toBe('Email Triage one-click unsubscribe');
  });

  it('never contacts a private address', async () => {
    let contacted = false;
    google.use(
      http.all(LINK, () => {
        contacted = true;
        return new HttpResponse(null, { status: 200 });
      }),
    );
    await expect(
      oneClickUnsubscribe(LINK, { resolve: resolvesTo('192.168.1.10') }),
    ).rejects.toMatchObject({ problem: 'private-address' });
    await expect(
      oneClickUnsubscribe(LINK, { resolve: resolvesTo('0.0.0.0') }),
    ).rejects.toMatchObject({ problem: 'dns-blocked' });
    expect(contacted).toBe(false);
  });

  it('connects to the address it checked, not a second DNS answer', async () => {
    let lookupResult: unknown;
    const fakeRequest = ((
      _url: URL,
      options: {
        lookup: (host: string, opts: object, done: (e: unknown, address: string) => void) => void;
      },
    ) => {
      options.lookup('news.example.com', { all: false }, (_e: unknown, address: string) => {
        lookupResult = address;
      });
      throw new Error('stop here');
    }) as never;
    await expect(
      oneClickUnsubscribe(LINK, { resolve: publicHost, request: fakeRequest }),
    ).rejects.toThrow('stop here');
    expect(lookupResult).toBe('1.1.1.1');
  });

  it('doesn’t follow a redirect', async () => {
    let followed = false;
    google.use(
      http.all(LINK, () => HttpResponse.redirect('https://elsewhere.example.com/landing', 302)),
      http.all('https://elsewhere.example.com/landing', () => {
        followed = true;
        return new HttpResponse(null, { status: 200 });
      }),
    );
    await expect(oneClickUnsubscribe(LINK, { resolve: publicHost })).rejects.toMatchObject({
      problem: 'rejected',
    });
    expect(followed).toBe(false);
  });

  it('reports an error answer', async () => {
    google.use(http.all(LINK, () => new HttpResponse('nope', { status: 500 })));
    await expect(oneClickUnsubscribe(LINK, { resolve: publicHost })).rejects.toMatchObject({
      problem: 'rejected',
      message: 'The unsubscribe website answered with an error (500).',
    });
  });

  it('gives up when the website doesn’t answer in time', async () => {
    google.use(
      http.all(LINK, async () => {
        await delay('infinite');
        return new HttpResponse(null, { status: 200 });
      }),
    );
    await expect(
      oneClickUnsubscribe(LINK, { resolve: publicHost, timeoutMs: 50 }),
    ).rejects.toMatchObject({ problem: 'timeout' });
  });

  it('refuses an HTTP link before doing anything', async () => {
    await expect(
      oneClickUnsubscribe('http://news.example.com/u', { resolve: publicHost }),
    ).rejects.toMatchObject({ problem: 'not-https' });
  });
});
