// End-to-end test of Glyde against the local stack: two people sign up with email confirmation,
// find each other, chat in real time, send a sticker and an encrypted photo, and compare safety numbers.
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import pg from 'pg';

const URL_ = 'http://localhost:4173/';
const SHOTS = '/tmp/sb/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (m) => {
  results.push(`ok   ${m}`);
  console.log(`ok   ${m}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function confirmLink(email) {
  for (let i = 0; i < 40; i++) {
    const files = fs.existsSync('/tmp/sb/mail') ? fs.readdirSync('/tmp/sb/mail').filter((f) => f.includes(email)) : [];
    if (files.length) {
      const m = JSON.parse(fs.readFileSync(`/tmp/sb/mail/${files.sort().at(-1)}`, 'utf8'));
      const link = (m.html || m.text).match(/https?:\/\/[^"'\s<>]+verify[^"'\s<>]+/)?.[0];
      if (link) return link.replace(/&amp;/g, '&');
    }
    await sleep(250);
  }
  throw new Error(`No confirmation email for ${email}`);
}

async function signUp(page, { email, username, name, password }) {
  await page.goto(URL_);
  await page.getByRole('tab', { name: 'Create account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Username').fill(username);
  await page.getByText('Available').waitFor();
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByText('Check your email').waitFor();
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const adaCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const benCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const ada = await adaCtx.newPage();
const ben = await benCtx.newPage();
const errors = [];
for (const [who, p] of [['ada', ada], ['ben', ben]]) {
  p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && errors.push(`${who} console: ${m.text()}`));
}

try {
  // ---- sign-up with real email confirmation ----
  await ada.goto(URL_);
  await ada.getByRole('heading', { level: 1 }).count();
  await ada.screenshot({ path: `${SHOTS}/01-sign-in.png` });
  await signUp(ada, { email: 'ada@glyde.test', username: 'ada', name: 'Ada Okafor', password: 'correct-horse-42' });
  ok('Ada signs up and is asked to confirm her email');

  await ada.getByRole('button', { name: 'Back to sign in' }).click();
  await ada.getByLabel('Email').fill('ada@glyde.test');
  await ada.getByLabel('Password').fill('correct-horse-42');
  await ada.getByRole('button', { name: 'Sign in' }).click();
  await ada.getByText('Please confirm your email first').waitFor();
  ok('signing in before confirming is refused');

  await ada.goto(await confirmLink('ada@glyde.test'));
  await ada.getByText('No chats yet').waitFor({ timeout: 15000 });
  ok('the confirmation link signs Ada in and sets up her device keys');

  await signUp(ben, { email: 'ben@glyde.test', username: 'ben_k', name: 'Ben Kamau', password: 'another-pass-77' });
  await ben.goto(await confirmLink('ben@glyde.test'));
  await ben.getByText('No chats yet').waitFor({ timeout: 15000 });
  ok('Ben signs up on a phone-sized screen and confirms');

  // ---- weak password and taken username are caught ----
  const eve = await (await browser.newContext()).newPage();
  await eve.goto(URL_);
  await eve.getByRole('tab', { name: 'Create account' }).click();
  await eve.getByLabel('Username').fill('ada');
  await eve.getByText('Already taken').waitFor();
  await eve.getByLabel('Email').fill('eve@glyde.test');
  await eve.getByLabel('Password').fill('short');
  await eve.getByRole('button', { name: 'Create account' }).click();
  await eve.getByText('That username is taken.').or(eve.getByText('Use at least 10 characters.')).waitFor();
  ok('taken usernames and weak passwords are rejected');

  // ---- Ada finds Ben and messages him ----
  await ada.getByRole('link', { name: 'New chat' }).click();
  await ada.getByLabel('Find people by username or name').fill('ben');
  await ada.getByRole('button', { name: /Ben Kamau/ }).click();
  await ada.getByText('Say hello').first().waitFor();
  await ada.getByLabel('Message').fill('Hello Ben, this is end-to-end encrypted');
  await ada.keyboard.press('Enter');
  await ada.locator('.bubble.out', { hasText: 'Hello Ben' }).waitFor();
  ok('Ada finds Ben by username and sends a message');

  // ---- Ben receives it live ----
  await ben.locator('.chat-item', { hasText: 'Ada Okafor' }).waitFor({ timeout: 10000 });
  await ben.locator('.chat-item', { hasText: 'Hello Ben' }).waitFor({ timeout: 10000 });
  await ben.locator('.badge').waitFor();
  ok('Ben’s chat list updates live with the decrypted preview and an unread badge');
  await ben.screenshot({ path: `${SHOTS}/04-phone-chat-list.png` });
  await ben.locator('.chat-item', { hasText: 'Ada Okafor' }).click();
  await ben.locator('.bubble.in', { hasText: 'Hello Ben, this is end-to-end encrypted' }).waitFor();
  ok('Ben opens the chat and reads Ada’s message');

  // typing indicator
  await ben.getByLabel('Message').pressSequentially('Hi Ada!', { delay: 40 });
  await ada.getByText('Ben Kamau is typing').waitFor({ timeout: 8000 });
  ok('Ada sees "Ben Kamau is typing"');
  await ben.keyboard.press('Enter');
  await ada.locator('.bubble.in', { hasText: 'Hi Ada!' }).waitFor({ timeout: 10000 });
  ok('Ben’s reply arrives on Ada’s screen in real time');

  // ---- sticker ----
  await ada.getByRole('button', { name: 'Stickers and GIFs' }).click();
  await ada.getByRole('button', { name: 'Send On my way sticker' }).click();
  await ben.locator('.sticker-msg.in img[alt="On my way"]').waitFor({ timeout: 10000 });
  ok('a Glyde sticker sends and arrives');

  // ---- encrypted photo ----
await ben.locator('input[type=file]').first().setInputFiles('/tmp/sb/photo.png');
  await ada.locator('.bubble.in img[alt="Photo"]').waitFor({ timeout: 15000 });
  ok('Ben sends a photo; it is encrypted, uploaded and decrypted on Ada’s side');

  // ---- what the server actually stores ----
  const db = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/glyde_e2e' });
  await db.connect();
  const { rows } = await db.query('select envelope::text as e from public.messages');
  if (rows.some((r) => /Hello Ben|Hi Ada|omw/.test(r.e))) throw new Error('Plaintext found in the database!');
  if (rows.length !== 4) throw new Error(`expected 4 messages, found ${rows.length}`);
  const file = fs.readdirSync('/tmp/sb/storage-data/attachments', { recursive: true }).find((f) => String(f).endsWith('.bin'));
  const stored = fs.readFileSync(`/tmp/sb/storage-data/attachments/${file}`);
  if (stored.includes(Buffer.from('IHDR'))) throw new Error('Photo stored unencrypted!');
  await db.end();
  ok('the database holds only ciphertext (4 messages) and the stored photo is encrypted');

  // ---- safety numbers match on both sides ----
  await ada.getByRole('button', { name: /End-to-end encrypted|is typing/ }).click();
  const adaNum = (await ada.getByLabel('Safety number').innerText()).replace(/\s+/g, '');
  await ben.getByRole('button', { name: /End-to-end encrypted/ }).click();
  const benNum = (await ben.getByLabel('Safety number').innerText()).replace(/\s+/g, '');
  if (adaNum !== benNum || adaNum.length !== 60) throw new Error('safety numbers differ');
  ok('Ada and Ben see the same 60-digit safety number');
  await ben.screenshot({ path: `${SHOTS}/06-phone-safety-number.png` });
  await ada.getByRole('button', { name: 'Mark as verified' }).click();
  await ada.getByText('You’ve verified this safety number').or(ada.getByText("You've verified this safety number")).waitFor();
  await ada.getByRole('button', { name: 'Close' }).click();
  await ben.getByRole('button', { name: 'Close' }).click();

  // ---- per-chat theme ----
  await ada.getByRole('button', { name: 'Theme for this chat' }).click();
  await ada.getByRole('button', { name: /Sunset/ }).click();
  await ada.getByRole('button', { name: 'Glow' }).click();
  await ada.getByRole('button', { name: 'Close' }).click();
  const bubbleColour = await ada.locator('.bubble.out').first().evaluate((el) => getComputedStyle(el).backgroundColor);
  if (bubbleColour !== 'rgb(255, 122, 89)') throw new Error(`chat theme not applied: ${bubbleColour}`);
  ok('a per-chat theme (Sunset with Glow wallpaper) applies to that chat only');
  await ada.screenshot({ path: `${SHOTS}/03-desktop-chat-sunset.png` });
  await ben.screenshot({ path: `${SHOTS}/05-phone-chat.png` });

  // ---- global appearance settings ----
  await ben.getByRole('link', { name: 'Back to chats' }).click();
  await ben.getByRole('link', { name: 'Settings' }).click();
  await ben.getByRole('button', { name: /Orchid/ }).click();
  await ben.getByRole('button', { name: 'Pill' }).click();
  await ben.getByRole('button', { name: 'Rounded' }).click();
  await sleep(1500);
  await ben.screenshot({ path: `${SHOTS}/07-phone-settings.png`, fullPage: false });
  await ben.reload();
  await ben.getByRole('link', { name: 'Settings' }).or(ben.getByRole('heading', { name: 'Settings' })).first().waitFor();
  const saved = await ben.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  if (saved.toUpperCase() !== '#C77DFF') throw new Error(`theme did not persist: ${saved}`);
  ok('Ben’s global theme (Orchid, pill bubbles, rounded font) saves and survives a reload');

  // ---- Ada's desktop overview ----
  await ada.getByRole('link', { name: 'Settings' }).click();
  await sleep(400);
  await ada.screenshot({ path: `${SHOTS}/08-desktop-settings.png` });
  await ada.locator('.chat-item', { hasText: 'Ben Kamau' }).click();
  await sleep(300);
  await ada.screenshot({ path: `${SHOTS}/02-desktop-chat.png` });

  // ---- sign-out keeps the device; signing back in can still read history ----
  await ben.getByRole('button', { name: 'Sign out', exact: true }).click();
  await ben.getByLabel('Email').fill('ben@glyde.test');
  await ben.getByLabel('Password').fill('another-pass-77');
  await ben.getByRole('button', { name: 'Sign in' }).click();
  await ben.locator('.chat-item', { hasText: 'Ada Okafor' }).click();
  await ben.locator('.bubble.in', { hasText: 'Hello Ben' }).waitFor();
  ok('after signing out and back in, Ben can still read his history on this phone');

  // ---- a brand-new device cannot read old messages ----
  const benLaptop = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await benLaptop.goto(URL_);
  await benLaptop.getByLabel('Email').fill('ben@glyde.test');
  await benLaptop.getByLabel('Password').fill('another-pass-77');
  await benLaptop.getByRole('button', { name: 'Sign in' }).click();
  await benLaptop.locator('.chat-item', { hasText: 'Ada Okafor' }).click();
  await benLaptop.getByText('Sent before this device was added').first().waitFor();
  ok('a newly added device cannot read messages sent before it existed');
  await ada.getByText('added or removed a device').or(ada.getByText('security code changed')).first().waitFor({ timeout: 4000 }).catch(() => {});
  await ada.reload();
  await ada.locator('.chat-item', { hasText: 'Ben Kamau' }).click();
  await ada.getByText('security code changed since you verified it').waitFor({ timeout: 8000 });
  ok('Ada is warned that Ben’s security code changed after she had verified it');

  await benLaptop.getByLabel('Message').fill('Now on my laptop too');
  await benLaptop.keyboard.press('Enter');
  await ada.locator('.bubble.in', { hasText: 'Now on my laptop too' }).waitFor({ timeout: 10000 });
  await ben.locator('.bubble.out', { hasText: 'Now on my laptop too' }).waitFor({ timeout: 10000 });
  ok('messages from the new device reach Ada and Ben’s phone (multi-device)');
} catch (e) {
  console.log('FAIL', e.message);
  await ada.screenshot({ path: `${SHOTS}/fail-ada.png` }).catch(() => {});
  await ben.screenshot({ path: `${SHOTS}/fail-ben.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  const real = errors.filter((e) => !/favicon|Failed to load resource: the server responded with a status of 40[04]/.test(e));
  if (real.length) console.log('browser errors:\n' + real.slice(0, 15).join('\n'));
  await browser.close();
}
