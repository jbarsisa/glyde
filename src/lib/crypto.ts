/**
 * Glyde end-to-end encryption (prototype protocol "glyde-e2ee-v1").
 *
 * Every device holds its own ECDH P-256 key pair. The private key is created
 * non-extractable inside Web Crypto and never leaves the device.
 *
 * Sending a message:
 *   1. A fresh random 256-bit content key encrypts the payload with AES-256-GCM.
 *      The conversation id and sender device id are bound in as associated data.
 *   2. For every recipient device (including the sender's own other devices) the
 *      content key is wrapped: ECDH(sender device, recipient device) -> HKDF-SHA-256
 *      with a fresh random salt -> AES-256-GCM key -> encrypt the content key.
 *   3. The server stores only ciphertext, IVs, salts and wrapped keys.
 *
 * Limits, stated plainly: there is no ratchet yet, so this has no forward secrecy
 * or post-compromise security. The roadmap replaces this layer with MLS (RFC 9420).
 */

export const PROTOCOL = 'glyde-e2ee-v1';
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

// ---------- encoding helpers ----------
export function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));
}

// ---------- device keys ----------
export async function generateDeviceKeyPair(): Promise<CryptoKeyPair> {
  // extractable=false: the private key can be used but never exported.
  return subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) as Promise<CryptoKeyPair>;
}
export async function exportPublicKey(key: CryptoKey): Promise<string> {
  return toB64(await subtle().exportKey('raw', key));
}
export async function importPublicKey(b64: string): Promise<CryptoKey> {
  return subtle().importKey('raw', fromB64(b64), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
}

// ---------- envelopes ----------
export interface WrappedKey {
  w: string; // wrapped content key
  i: string; // iv used for wrapping
  s: string; // HKDF salt
}
export interface Envelope {
  v: 1;
  ct: string; // payload ciphertext
  iv: string; // payload iv
  keys: Record<string, WrappedKey>; // recipient device id -> wrapped content key
}
export interface RecipientDevice {
  deviceId: string;
  publicKey: string; // base64 raw P-256 point
}

function payloadAad(conversationId: string, senderDeviceId: string) {
  return enc.encode(`${PROTOCOL}|msg|${conversationId}|${senderDeviceId}`);
}
async function wrappingKey(myPrivate: CryptoKey, theirPublic: CryptoKey, salt: Uint8Array<ArrayBuffer>, from: string, to: string) {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: theirPublic }, myPrivate, 256);
  const ikm = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(`${PROTOCOL}|wrap|${from}|${to}`) },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBytes(
  plaintext: Uint8Array<ArrayBuffer>,
  opts: { conversationId: string; senderDeviceId: string; senderPrivateKey: CryptoKey; recipients: RecipientDevice[] },
): Promise<Envelope> {
  if (opts.recipients.length === 0) throw new Error('No recipient devices');
  const rawKey = randomBytes(32);
  const contentKey = await subtle().importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const iv = randomBytes(12);
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: payloadAad(opts.conversationId, opts.senderDeviceId) },
    contentKey,
    plaintext,
  );
  const keys: Record<string, WrappedKey> = {};
  for (const r of opts.recipients) {
    const salt = randomBytes(16);
    const wiv = randomBytes(12);
    const wk = await wrappingKey(opts.senderPrivateKey, await importPublicKey(r.publicKey), salt, opts.senderDeviceId, r.deviceId);
    const wrapped = await subtle().encrypt({ name: 'AES-GCM', iv: wiv }, wk, rawKey);
    keys[r.deviceId] = { w: toB64(wrapped), i: toB64(wiv), s: toB64(salt) };
  }
  rawKey.fill(0);
  return { v: 1, ct: toB64(ct), iv: toB64(iv), keys };
}

export class NoKeyForDeviceError extends Error {
  constructor() {
    super('This message was not encrypted for this device');
  }
}

export async function decryptBytes(
  env: Envelope,
  opts: { conversationId: string; senderDeviceId: string; senderPublicKey: string; myDeviceId: string; myPrivateKey: CryptoKey },
): Promise<Uint8Array<ArrayBuffer>> {
  const mine = env.keys[opts.myDeviceId];
  if (!mine) throw new NoKeyForDeviceError();
  const wk = await wrappingKey(opts.myPrivateKey, await importPublicKey(opts.senderPublicKey), fromB64(mine.s), opts.senderDeviceId, opts.myDeviceId);
  const rawKey = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(mine.i) }, wk, fromB64(mine.w)));
  const contentKey = await subtle().importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  rawKey.fill(0);
  const pt = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromB64(env.iv), additionalData: payloadAad(opts.conversationId, opts.senderDeviceId) },
    contentKey,
    fromB64(env.ct),
  );
  return new Uint8Array(pt);
}

export async function encryptJson(value: unknown, opts: Parameters<typeof encryptBytes>[1]) {
  return encryptBytes(enc.encode(JSON.stringify(value)), opts);
}
export async function decryptJson<T>(env: Envelope, opts: Parameters<typeof decryptBytes>[1]): Promise<T> {
  return JSON.parse(dec.decode(await decryptBytes(env, opts))) as T;
}

// ---------- attachments (photos, imported stickers) ----------
export async function encryptFile(data: ArrayBuffer): Promise<{ blob: Uint8Array<ArrayBuffer>; key: string; iv: string }> {
  const raw = randomBytes(32);
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const iv = randomBytes(12);
  const blob = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(`${PROTOCOL}|file`) }, key, data));
  const out = { blob, key: toB64(raw), iv: toB64(iv) };
  raw.fill(0);
  return out;
}
export async function decryptFile(blob: ArrayBuffer, keyB64: string, ivB64: string): Promise<ArrayBuffer> {
  const key = await subtle().importKey('raw', fromB64(keyB64), 'AES-GCM', false, ['decrypt']);
  return subtle().decrypt({ name: 'AES-GCM', iv: fromB64(ivB64), additionalData: enc.encode(`${PROTOCOL}|file`) }, key, blob);
}

// ---------- safety numbers ----------
/**
 * A 60-digit code both people see identically. Each side's identity is the sorted
 * list of their device public keys, so a new or swapped device changes the number.
 */
export async function safetyNumber(mine: string[], theirs: string[]): Promise<string> {
  const part = async (keys: string[]) => {
    const h = new Uint8Array(await subtle().digest('SHA-512', enc.encode(`${PROTOCOL}|id|` + [...keys].sort().join(','))));
    const groups: string[] = [];
    for (let g = 0; g < 6; g++) {
      let n = 0;
      for (let b = 0; b < 5; b++) n = n * 256 + h[g * 5 + b];
      groups.push(String(n % 100000).padStart(5, '0'));
    }
    return groups;
  };
  const a = await part(mine);
  const b = await part(theirs);
  const [first, second] = a.join('') <= b.join('') ? [a, b] : [b, a];
  return [...first, ...second].join(' ');
}

export async function fingerprint(publicKey: string): Promise<string> {
  const h = new Uint8Array(await subtle().digest('SHA-256', fromB64(publicKey)));
  return Array.from(h.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
}
