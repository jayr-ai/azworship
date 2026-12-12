// Phone notifications (Web Push). The app subscribes this device and saves the subscription
// to Supabase; the "notify" Edge Function sends the notifications.
import { supabase } from './cloud';
import { getSession } from './repo';

/** Public half of the VAPID key pair (the private half is a Supabase secret). */
export const VAPID_PUBLIC_KEY = 'BEtX3Pf11LdUK5tavCZlyKOfAtnB3QlPhqTp-z1Tq7hE8CU-GWyxjNxHcnAwlt9cprN4HXxTIVqKOjdQ8eBx39k';

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export type PushState = 'unsupported' | 'ios-needs-install' | 'denied' | 'off' | 'on';

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return isIos() && !isStandalone() ? 'ios-needs-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || isIos()) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Browser';
}

export async function enablePush(): Promise<void> {
  if (!supabase) throw new Error('Cloud sync is not set up in this build.');
  const s = await getSession();
  if (!s) throw new Error('Join your team first (Settings → Team & Sync).');
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed. You can allow them in your phone settings for this app.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) });
  const j = sub.toJSON();
  const { error } = await supabase
    .from('push_subscriptions')
    .upsert({ team_id: s.teamId, member_id: s.memberId, endpoint: j.endpoint, subscription: j, device: deviceName() }, { onConflict: 'endpoint' });
  if (error) throw error;
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  if (supabase) await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

export interface NotifyResult { sent: number; devices: number; people: number; noDevice: string[]; failed: number[] }

export async function notify(body: Record<string, unknown>): Promise<NotifyResult> {
  if (!supabase) throw new Error('Cloud sync is not set up in this build.');
  const { data, error } = await supabase.functions.invoke('notify', { body });
  if (error) {
    let msg = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx ? await ctx.json() : null;
      if (j?.error) msg = j.error;
    } catch { /* keep message */ }
    if (/Failed to send a request|not found|404/i.test(msg)) msg = 'The notification service is not set up yet (deploy the "notify" function in Supabase).';
    throw new Error(msg);
  }
  return data as NotifyResult;
}
