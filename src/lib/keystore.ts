import { createStore, del, get, set } from 'idb-keyval';
import { exportPublicKey, generateDeviceKeyPair } from './crypto';
import { supabase } from './supabase';

// IndexedDB keeps CryptoKey objects as they are, so the private key stays non-extractable.
const store = createStore('glyde', 'keys');

export interface LocalDevice {
  deviceId: string;
  userId: string;
  privateKey: CryptoKey;
  publicKey: string;
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'device';
  if ('__TAURI_INTERNALS__' in window) return `Glyde desktop on ${os}`;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${browser} on ${os}`;
}

/** Loads this device's key, or creates and registers a new one. */
export async function ensureDevice(userId: string): Promise<LocalDevice> {
  const existing = await get<LocalDevice>(`device:${userId}`, store);
  if (existing) {
    const { data, error } = await supabase.from('devices').select('id').eq('id', existing.deviceId).maybeSingle();
    if (error) throw error;
    if (data) {
      void supabase.from('devices').update({ last_seen_at: new Date().toISOString() }).eq('id', existing.deviceId).then(() => undefined);
      return existing;
    }
    // The device was removed (for example from another device's settings): start afresh.
  }
  const kp = await generateDeviceKeyPair();
  const publicKey = await exportPublicKey(kp.publicKey);
  const { data, error } = await supabase
    .from('devices')
    .insert({ user_id: userId, public_key: publicKey, label: deviceLabel() })
    .select('id')
    .single();
  if (error) throw error;
  const dev: LocalDevice = { deviceId: data.id, userId, privateKey: kp.privateKey, publicKey };
  await set(`device:${userId}`, dev, store);
  return dev;
}

/** Deletes this device's keys and unregisters it. Its old messages can no longer be read here. */
export async function forgetDevice(userId: string) {
  const existing = await get<LocalDevice>(`device:${userId}`, store);
  if (existing) await supabase.from('devices').delete().eq('id', existing.deviceId);
  await del(`device:${userId}`, store);
}

// ---------- trust on first use: remember each contact's devices ----------
export interface KnownDevices {
  keys: string[]; // sorted public keys
  verified: boolean;
}
export async function getKnown(userId: string, contactId: string) {
  return get<KnownDevices>(`known:${userId}:${contactId}`, store);
}
export async function setKnown(userId: string, contactId: string, value: KnownDevices) {
  await set(`known:${userId}:${contactId}`, value, store);
}

// ---------- imported sticker pack (stays on this device) ----------
export interface LocalSticker {
  id: string;
  mime: string;
  data: ArrayBuffer;
  w: number;
  h: number;
}
export async function listStickers(userId: string): Promise<LocalSticker[]> {
  return (await get<LocalSticker[]>(`stickers:${userId}`, store)) ?? [];
}
export async function saveStickers(userId: string, stickers: LocalSticker[]) {
  await set(`stickers:${userId}`, stickers, store);
}
