import { describe, expect, it } from 'vitest';
import {
  decryptBytes,
  decryptFile,
  decryptJson,
  encryptBytes,
  encryptFile,
  encryptJson,
  exportPublicKey,
  generateDeviceKeyPair,
  NoKeyForDeviceError,
  safetyNumber,
  toB64,
  fromB64,
} from '../src/lib/crypto';

async function device(id: string) {
  const kp = await generateDeviceKeyPair();
  return { id, kp, pub: await exportPublicKey(kp.publicKey) };
}

describe('glyde-e2ee-v1', () => {
  it('round-trips a message to every recipient device, including the sender', async () => {
    const alice = await device('alice-phone');
    const aliceLaptop = await device('alice-laptop');
    const bob = await device('bob-phone');
    const env = await encryptJson(
      { t: 'text', body: 'See you at 7' },
      {
        conversationId: 'conv-1',
        senderDeviceId: alice.id,
        senderPrivateKey: alice.kp.privateKey,
        recipients: [alice, aliceLaptop, bob].map((d) => ({ deviceId: d.id, publicKey: d.pub })),
      },
    );
    for (const d of [alice, aliceLaptop, bob]) {
      const out = await decryptJson<{ body: string }>(env, {
        conversationId: 'conv-1',
        senderDeviceId: alice.id,
        senderPublicKey: alice.pub,
        myDeviceId: d.id,
        myPrivateKey: d.kp.privateKey,
      });
      expect(out.body).toBe('See you at 7');
    }
  });

  it('never puts plaintext in the envelope', async () => {
    const a = await device('a');
    const b = await device('b');
    const env = await encryptJson('top secret plans', {
      conversationId: 'c',
      senderDeviceId: a.id,
      senderPrivateKey: a.kp.privateKey,
      recipients: [{ deviceId: b.id, publicKey: b.pub }],
    });
    expect(JSON.stringify(env)).not.toContain('secret');
  });

  it('refuses a device the message was not encrypted for', async () => {
    const a = await device('a');
    const b = await device('b');
    const eve = await device('eve');
    const env = await encryptBytes(new TextEncoder().encode('hi') as Uint8Array<ArrayBuffer>, {
      conversationId: 'c',
      senderDeviceId: a.id,
      senderPrivateKey: a.kp.privateKey,
      recipients: [{ deviceId: b.id, publicKey: b.pub }],
    });
    await expect(
      decryptBytes(env, { conversationId: 'c', senderDeviceId: a.id, senderPublicKey: a.pub, myDeviceId: eve.id, myPrivateKey: eve.kp.privateKey }),
    ).rejects.toBeInstanceOf(NoKeyForDeviceError);
    // Even if Eve relabels herself as Bob, she cannot unwrap Bob's key.
    await expect(
      decryptBytes(env, { conversationId: 'c', senderDeviceId: a.id, senderPublicKey: a.pub, myDeviceId: b.id, myPrivateKey: eve.kp.privateKey }),
    ).rejects.toThrow();
  });

  it('detects tampering, a forged sender and a replay into another conversation', async () => {
    const a = await device('a');
    const b = await device('b');
    const mallory = await device('mallory');
    const env = await encryptBytes(new TextEncoder().encode('pay £10') as Uint8Array<ArrayBuffer>, {
      conversationId: 'c1',
      senderDeviceId: a.id,
      senderPrivateKey: a.kp.privateKey,
      recipients: [{ deviceId: b.id, publicKey: b.pub }],
    });
    const base = { senderDeviceId: a.id, senderPublicKey: a.pub, myDeviceId: b.id, myPrivateKey: b.kp.privateKey };

    const flipped = fromB64(env.ct);
    flipped[0] ^= 1;
    await expect(decryptBytes({ ...env, ct: toB64(flipped) }, { ...base, conversationId: 'c1' })).rejects.toThrow();
    await expect(decryptBytes(env, { ...base, conversationId: 'c2' })).rejects.toThrow();
    await expect(decryptBytes(env, { ...base, conversationId: 'c1', senderPublicKey: mallory.pub })).rejects.toThrow();
    await expect(decryptBytes(env, { ...base, conversationId: 'c1' })).resolves.toBeInstanceOf(Uint8Array);
  });

  it('uses a fresh key and IV for every message', async () => {
    const a = await device('a');
    const b = await device('b');
    const opts = { conversationId: 'c', senderDeviceId: a.id, senderPrivateKey: a.kp.privateKey, recipients: [{ deviceId: b.id, publicKey: b.pub }] };
    const e1 = await encryptJson('same', opts);
    const e2 = await encryptJson('same', opts);
    expect(e1.ct).not.toBe(e2.ct);
    expect(e1.iv).not.toBe(e2.iv);
    expect(e1.keys.b.w).not.toBe(e2.keys.b.w);
  });

  it('keeps private keys non-extractable', async () => {
    const a = await device('a');
    expect(a.kp.privateKey.extractable).toBe(false);
    await expect(globalThis.crypto.subtle.exportKey('pkcs8', a.kp.privateKey)).rejects.toThrow();
  });

  it('encrypts files and rejects a wrong key', async () => {
    const data = new TextEncoder().encode('image bytes').buffer as ArrayBuffer;
    const { blob, key, iv } = await encryptFile(data);
    const back = new TextDecoder().decode(await decryptFile(blob.buffer as ArrayBuffer, key, iv));
    expect(back).toBe('image bytes');
    const other = await encryptFile(data);
    await expect(decryptFile(blob.buffer as ArrayBuffer, other.key, iv)).rejects.toThrow();
  });

  it('gives both people the same safety number, which changes with a new device', async () => {
    const a = await device('a');
    const b = await device('b');
    const b2 = await device('b2');
    const ab = await safetyNumber([a.pub], [b.pub]);
    const ba = await safetyNumber([b.pub], [a.pub]);
    expect(ab).toBe(ba);
    expect(ab.replace(/ /g, '')).toMatch(/^\d{60}$/);
    expect(await safetyNumber([a.pub], [b.pub, b2.pub])).not.toBe(ab);
  });
});
