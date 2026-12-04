import { decryptFile, decryptJson, encryptFile, encryptJson, NoKeyForDeviceError } from './crypto';
import type { LocalDevice } from './keystore';
import { supabase } from './supabase';
import type { Decoded, DeviceRow, MessageRow, Payload } from './types';

// ---------- device directory ----------
const deviceCache = new Map<string, { at: number; rows: DeviceRow[] }>();
const keyById = new Map<string, string>();

export async function devicesFor(userIds: string[], fresh = false): Promise<DeviceRow[]> {
  const now = Date.now();
  const missing = userIds.filter((u) => fresh || !deviceCache.has(u) || now - deviceCache.get(u)!.at > 60_000);
  if (missing.length) {
    const { data, error } = await supabase.from('devices').select('*').in('user_id', missing);
    if (error) throw error;
    for (const u of missing) deviceCache.set(u, { at: now, rows: [] });
    for (const d of data as DeviceRow[]) {
      deviceCache.get(d.user_id)!.rows.push(d);
      keyById.set(d.id, d.public_key);
    }
  }
  return userIds.flatMap((u) => deviceCache.get(u)?.rows ?? []);
}

async function publicKeyOf(deviceId: string): Promise<string | null> {
  if (keyById.has(deviceId)) return keyById.get(deviceId)!;
  const { data } = await supabase.from('devices').select('*').eq('id', deviceId).maybeSingle();
  if (!data) return null;
  keyById.set(deviceId, (data as DeviceRow).public_key);
  return (data as DeviceRow).public_key;
}

// ---------- sending ----------
export async function sendPayload(conversationId: string, memberIds: string[], me: LocalDevice, payload: Payload) {
  const devices = await devicesFor(memberIds, true);
  const recipients = devices.map((d) => ({ deviceId: d.id, publicKey: d.public_key }));
  if (!recipients.some((r) => r.deviceId === me.deviceId)) recipients.push({ deviceId: me.deviceId, publicKey: me.publicKey });
  const envelope = await encryptJson(payload, {
    conversationId,
    senderDeviceId: me.deviceId,
    senderPrivateKey: me.privateKey,
    recipients,
  });
  const { data, error } = await supabase
    .from('messages')
    .insert({ conversation_id: conversationId, sender_id: me.userId, sender_device_id: me.deviceId, envelope })
    .select('*')
    .single();
  if (error) throw error;
  decodedCache.set(data.id, { ok: true, payload });
  return data as MessageRow;
}

// ---------- receiving ----------
const decodedCache = new Map<string, Decoded>();

export async function decode(row: Pick<MessageRow, 'id' | 'sender_device_id' | 'envelope'> & { conversation_id: string }, me: LocalDevice): Promise<Decoded> {
  const hit = decodedCache.get(row.id);
  if (hit) return hit;
  let out: Decoded;
  try {
    const senderKey = await publicKeyOf(row.sender_device_id);
    if (!senderKey) throw new Error('Unknown sender device');
    const payload = await decryptJson<Payload>(row.envelope, {
      conversationId: row.conversation_id,
      senderDeviceId: row.sender_device_id,
      senderPublicKey: senderKey,
      myDeviceId: me.deviceId,
      myPrivateKey: me.privateKey,
    });
    out = { ok: true, payload };
  } catch (e) {
    out = { ok: false, reason: e instanceof NoKeyForDeviceError ? 'not-for-device' : 'unreadable' };
  }
  decodedCache.set(row.id, out);
  return out;
}

export function previewText(d: Decoded | undefined): string {
  if (!d) return '';
  if (!d.ok) return d.reason === 'not-for-device' ? 'Sent before this device was added' : 'Message could not be decrypted';
  switch (d.payload.t) {
    case 'text':
      return d.payload.body;
    case 'sticker':
      return 'Sticker';
    case 'gif':
      return 'GIF';
    case 'image':
      return d.payload.sticker ? 'Sticker' : 'Photo';
  }
}

// ---------- attachments ----------
const MAX_SIDE = 1600;

async function imageSize(blob: Blob): Promise<{ w: number; h: number; bitmap: ImageBitmap }> {
  const bitmap = await createImageBitmap(blob);
  return { w: bitmap.width, h: bitmap.height, bitmap };
}

/** Shrinks large photos before encrypting. Animated stickers and small images are sent as they are. */
async function prepare(file: Blob, asSticker: boolean): Promise<{ data: ArrayBuffer; mime: string; w: number; h: number }> {
  const { w, h, bitmap } = await imageSize(file);
  const keepAsIs = asSticker || file.type === 'image/gif' || (Math.max(w, h) <= MAX_SIDE && file.size < 1_500_000);
  if (keepAsIs) {
    bitmap.close();
    return { data: await file.arrayBuffer(), mime: file.type || 'image/png', w, h };
  }
  const scale = MAX_SIDE / Math.max(w, h);
  const cw = Math.round(w * Math.min(1, scale));
  const ch = Math.round(h * Math.min(1, scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, cw, ch);
  bitmap.close();
  const out = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not compress image'))), 'image/jpeg', 0.85));
  return { data: await out.arrayBuffer(), mime: 'image/jpeg', w: cw, h: ch };
}

export async function uploadImage(conversationId: string, file: Blob, asSticker = false): Promise<Payload> {
  if (file.size > 9_500_000) throw new Error('That image is too large (10 MB max).');
  const prepared = await prepare(file, asSticker);
  const { blob, key, iv } = await encryptFile(prepared.data);
  const path = `${conversationId}/${crypto.randomUUID()}.bin`;
  // Raw encrypted bytes, sent as the request body (no multipart wrapper).
  const { error } = await supabase.storage.from('attachments').upload(path, blob.buffer, {
    contentType: 'application/octet-stream',
    upsert: false,
  });
  if (error) throw error;
  return { t: 'image', path, key, iv, mime: prepared.mime, w: prepared.w, h: prepared.h, sticker: asSticker || undefined };
}

const blobUrls = new Map<string, Promise<string>>();
export function attachmentUrl(p: Extract<Payload, { t: 'image' }>): Promise<string> {
  if (!blobUrls.has(p.path)) {
    blobUrls.set(
      p.path,
      (async () => {
        const { data, error } = await supabase.storage.from('attachments').download(p.path);
        if (error) throw error;
        const plain = await decryptFile(await data.arrayBuffer(), p.key, p.iv);
        return URL.createObjectURL(new Blob([plain], { type: p.mime }));
      })(),
    );
  }
  return blobUrls.get(p.path)!;
}
