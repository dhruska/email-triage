import { createECDH, randomBytes, type ECDH } from 'node:crypto';
import { createRequire } from 'node:module';
import { delay, http, HttpResponse } from 'msw';
import webpush from 'web-push';
import { describe, expect, it } from 'vitest';
import { google } from '../test/google.js';
import { isAllowedEndpoint, sendPush, type PushDevice } from './send.js';

// The decryption half of RFC 8291, from the library web-push itself uses to encrypt.
const ece = createRequire(import.meta.url)('http_ece') as {
  decrypt(body: Buffer, params: { version: string; privateKey: ECDH; authSecret: Buffer }): Buffer;
};

const APPLE = 'https://web.push.apple.com/QGuQyavXutnMH-MadeUpToken';
const KEYS = webpush.generateVAPIDKeys();
const OPTIONS = { keys: KEYS, contact: 'mailto:email-triage@example.com' };

/** A made-up device, with real keys so the notification can be decrypted here. */
function device(endpoint = APPLE) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = randomBytes(16);
  const subscription: PushDevice = {
    endpoint,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: authSecret.toString('base64url'),
  };
  return { subscription, ecdh, authSecret };
}

describe('isAllowedEndpoint', () => {
  it.each([
    'https://web.push.apple.com/abc',
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-by3p.notify.windows.com/w/?token=abc',
  ])('allows the platform push service %s', (endpoint) => {
    expect(isAllowedEndpoint(endpoint)).toBe(true);
  });

  it.each([
    'http://web.push.apple.com/abc',
    'https://web.push.apple.com:8443/abc',
    'https://push.apple.com.evil.example/abc',
    'https://evilpush.apple.com.example/abc',
    'https://127.0.0.1/abc',
    'https://mail.tailnet.example/abc',
    'not a url',
  ])('refuses %s', (endpoint) => {
    expect(isAllowedEndpoint(endpoint)).toBe(false);
  });

  it('allows the fake push service only when it’s given', () => {
    expect(isAllowedEndpoint('http://127.0.0.1:4741/push/a')).toBe(false);
    expect(isAllowedEndpoint('http://127.0.0.1:4741/push/a', 'http://127.0.0.1:4741/')).toBe(true);
  });
});

describe('sendPush', () => {
  it('sends an encrypted, signed notification that only the device can read', async () => {
    const { subscription, ecdh, authSecret } = device();
    const seen: Request[] = [];
    google.use(
      http.post(APPLE, ({ request }) => {
        seen.push(request.clone());
        return new HttpResponse(null, { status: 201 });
      }),
    );
    const message = { title: 'VIP · Jordan Lee', url: '/m/abc', tag: 'alert-abc' };

    expect(await sendPush(subscription, message, OPTIONS)).toBe('sent');
    const [request] = seen;
    expect(request!.headers.get('content-encoding')).toBe('aes128gcm');
    expect(request!.headers.get('authorization')).toMatch(/^vapid t=.+, k=/);
    expect(request!.headers.get('ttl')).toBe('86400');
    expect(request!.headers.get('urgency')).toBe('high');

    const body = Buffer.from(await request!.arrayBuffer());
    expect(body.toString('latin1')).not.toContain('Jordan');
    const plain = ece.decrypt(body, { version: 'aes128gcm', privateKey: ecdh, authSecret });
    expect(JSON.parse(plain.toString('utf8'))).toEqual(message);
  });

  it('says to forget a device the push service no longer knows', async () => {
    for (const status of [404, 410]) {
      google.use(http.post(APPLE, () => new HttpResponse(null, { status })));
      expect(await sendPush(device().subscription, { title: 'x', url: '/' }, OPTIONS)).toBe('gone');
    }
  });

  it('reports other answers as a failure, without following redirects', async () => {
    let followed = false;
    google.use(
      http.post(APPLE, () => HttpResponse.redirect('https://elsewhere.example/catch', 307)),
      http.all('https://elsewhere.example/catch', () => {
        followed = true;
        return new HttpResponse(null, { status: 201 });
      }),
    );
    expect(await sendPush(device().subscription, { title: 'x', url: '/' }, OPTIONS)).toBe('failed');
    expect(followed).toBe(false);

    google.use(http.post(APPLE, () => new HttpResponse(null, { status: 500 })));
    expect(await sendPush(device().subscription, { title: 'x', url: '/' }, OPTIONS)).toBe('failed');
  });

  it('gives up when the push service doesn’t answer in time', async () => {
    google.use(
      http.post(APPLE, async () => {
        await delay('infinite');
        return new HttpResponse(null, { status: 201 });
      }),
    );
    expect(
      await sendPush(
        device().subscription,
        { title: 'x', url: '/' },
        { ...OPTIONS, timeoutMs: 50 },
      ),
    ).toBe('failed');
  });

  it('never sends to an address that isn’t a push service', async () => {
    const { subscription } = device('https://mail.tailnet.example/api/messages/archive');
    // MSW fails the test on any request it doesn't expect, so nothing may be sent.
    expect(await sendPush(subscription, { title: 'x', url: '/' }, OPTIONS)).toBe('gone');
  });

  it('forgets a device whose keys can’t be used', async () => {
    const broken = { ...device().subscription, p256dh: 'not-a-key' };
    expect(await sendPush(broken, { title: 'x', url: '/' }, OPTIONS)).toBe('gone');
  });
});
