const STORAGE_KEY = 'craftbot_bg_notify';
const NOTIFICATION_TAG = 'craftbot-background-active';

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function isBackgroundNotifySupported(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.isSecureContext) &&
    'Notification' in window &&
    'serviceWorker' in navigator
  );
}

export function getSavedBgNotifyPreference(): boolean {
  if (!isBackgroundNotifySupported()) return false;
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true' && Notification.permission === 'granted';
  } catch {
    return false;
  }
}

export function saveBgNotifyPreference(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {}
}

export function registerNotificationWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isBackgroundNotifySupported()) return Promise.resolve(null);
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .catch(() => null);
  }
  return registrationPromise;
}

export async function requestBackgroundNotifyPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
  if (!isBackgroundNotifySupported()) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      await registerNotificationWorker();
    }
    return result;
  } catch {
    return 'unsupported';
  }
}

export async function showBackgroundNotification(options: {
  title: string;
  body: string;
}): Promise<void> {
  if (!isBackgroundNotifySupported() || Notification.permission !== 'granted') return;
  try {
    const reg = await registerNotificationWorker();
    if (!reg) return;
    await reg.showNotification(options.title, {
      body: options.body,
      tag: NOTIFICATION_TAG,
      renotify: false,
      requireInteraction: false,
      silent: true,
    } as NotificationOptions);
  } catch {
    // Graceful no-op on browsers that restrict background notifications
  }
}

export async function clearBackgroundNotification(): Promise<void> {
  if (!isBackgroundNotifySupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!reg || !reg.getNotifications) return;
    const active = await reg.getNotifications({ tag: NOTIFICATION_TAG });
    for (const n of active) {
      n.close();
    }
  } catch {}
}
