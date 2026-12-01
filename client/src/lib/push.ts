import { api } from '@/api';

/*
 * Push notifications on this device, through its own push service (Apple's on an iPhone). The
 * service worker only shows notifications; it caches nothing.
 */

export type PushSupport =
  | 'supported'
  /** iPhone or iPad Safari: notifications work once the app is added to the Home Screen. */
  | 'add-to-home-screen'
  | 'unsupported';

const isAppleMobile = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function pushSupport(): PushSupport {
  const capable =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (isAppleMobile() && !isStandalone()) return 'add-to-home-screen';
  return capable ? 'supported' : 'unsupported';
}

/** A short name for this device, shown in Settings' device list. */
export function deviceName(): string {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return 'iPhone';
  if (/iPad/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'iPad';
  }
  if (/Android/.test(agent)) return 'Android';
  if (/Mac OS X/.test(agent)) return 'Mac';
  if (/Windows/.test(agent)) return 'Windows';
  return 'This device';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

async function registration() {
  return navigator.serviceWorker.register('/sw.js');
}

/** This device's push address if notifications are on here, or null. */
export async function currentEndpoint(): Promise<string | null> {
  if (pushSupport() !== 'supported') return null;
  const existing = await navigator.serviceWorker.getRegistration('/');
  const subscription = await existing?.pushManager.getSubscription();
  return subscription?.endpoint ?? null;
}

/** Asks permission, subscribes with the app's key and tells the server. Returns the address. */
export async function turnOn(): Promise<string> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      'Notifications are blocked for Email Triage. Allow them in this device’s settings, then try again.',
    );
  }
  const { publicKey } = await api.pushKey();
  const worker = await registration();
  await navigator.serviceWorker.ready;
  const subscription = await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });
  const json = subscription.toJSON() as {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };
  await api.addPushDevice({ endpoint: json.endpoint, keys: json.keys, name: deviceName() });
  return json.endpoint;
}

/** Stops notifications on this device. */
export async function turnOff(): Promise<void> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  const subscription = await existing?.pushManager.getSubscription();
  if (!subscription) return;
  await api.removePushDevice(subscription.endpoint);
  await subscription.unsubscribe();
}
