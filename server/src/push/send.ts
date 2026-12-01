import webpush from 'web-push';
import type { VapidKeys } from './keys.js';

/*
 * The only code that sends push notifications. A device's browser hands the app a push address;
 * the app sends there, encrypted so only that device can read it (RFC 8291), and signed with the
 * app's own key (RFC 8292). Only the platforms' own push services are allowed, so a made-up
 * address can't make the app send requests anywhere else. No redirects, and a time limit.
 * src/repo-guards.test.ts checks that nothing else sends. See CLAUDE.md.
 */

/** Push services run by the platforms themselves: Apple, Google, Mozilla and Microsoft. */
const PUSH_HOSTS = [
  'push.apple.com',
  'fcm.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
];

/** Whether a push address is a platform's push service, or the fake one when given. */
export function isAllowedEndpoint(endpoint: string, fakeOrigin?: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (fakeOrigin && url.origin === new URL(fakeOrigin).origin) return true;
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

export interface PushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** What a notification says: never the email's subject or text. */
export interface PushMessage {
  title: string;
  body?: string;
  /** A path in the app to open when it's tapped, such as /m/abc. */
  url: string;
  /** Replaces an earlier notification with the same tag. */
  tag?: string;
}

export type PushResult = 'sent' | 'gone' | 'failed';

export interface SendOptions {
  keys: VapidKeys;
  /** Who runs this server, for the push service; a mailto: or https: address. */
  contact: string;
  /** The fake push service's origin, for development and browser tests. */
  fakeOrigin?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Sends one notification to one device. "gone" means the device should be forgotten. */
export async function sendPush(
  device: PushDevice,
  message: PushMessage,
  options: SendOptions,
): Promise<PushResult> {
  if (!isAllowedEndpoint(device.endpoint, options.fakeOrigin)) return 'gone';
  let details;
  try {
    details = webpush.generateRequestDetails(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      JSON.stringify(message),
      {
        vapidDetails: {
          subject: options.contact,
          publicKey: options.keys.publicKey,
          privateKey: options.keys.privateKey,
        },
        TTL: 24 * 60 * 60,
        urgency: 'high',
      },
    );
  } catch {
    // Keys the device sent that can't be used: it can never receive a notification.
    return 'gone';
  }
  try {
    const response = await (options.fetch ?? fetch)(details.endpoint, {
      method: 'POST',
      headers: details.headers as Record<string, string>,
      body: details.body ? new Uint8Array(details.body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    if (response.status === 404 || response.status === 410) return 'gone';
    return response.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
