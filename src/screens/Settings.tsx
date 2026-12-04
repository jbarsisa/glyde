import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ThemeControls, ThemePreview } from '../components/ThemeControls';
import { Avatar, Icon, Mark, Wordmark } from '../components/ui';
import { config, isDesktop } from '../lib/config';
import { fingerprint } from '../lib/crypto';
import { forgetDevice, listStickers, saveStickers, type LocalSticker } from '../lib/keystore';
import { devicesFor } from '../lib/messaging';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import { themeVars } from '../lib/theme';
import type { DeviceRow } from '../lib/types';

const AVATAR_COLOURS = ['#00E5FF', '#7CFF6B', '#FF7A59', '#C77DFF', '#FF5C8A', '#F5C451', '#3B82F6', '#34D399', '#C9D1E0'];

export function Settings() {
  const { profile, theme, setTheme, refreshProfile, device } = useSession();
  const me = profile!;
  const [displayName, setDisplayName] = useState(me.display_name);
  const [saved, setSaved] = useState<string | null>(null);
  const previewVars = useMemo(() => themeVars(theme), [theme]);

  async function saveProfile(patch: Partial<{ display_name: string; avatar_color: string }>) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', me.id);
    if (!error) {
      await refreshProfile();
      setSaved('Saved');
      setTimeout(() => setSaved(null), 1500);
    }
  }

  return (
    <section className="page">
      <header className="page-head">
        <Link to="/" className="icon-btn back" aria-label="Back">
          <Icon name="back" size={26} />
        </Link>
        <h1>Settings</h1>
        {saved && <span className="ok-text tiny">{saved}</span>}
      </header>
      <div className="page-body">
        <div className="settings-grid">
          <div className="card">
            <h2>Profile</h2>
            <div className="profile-row">
              <Avatar name={me.display_name} colour={me.avatar_color} size={64} />
              <div>
                <strong>{me.display_name}</strong>
                <div className="muted">@{me.username}</div>
              </div>
            </div>
            <label className="field">
              <span>Display name</span>
              <input value={displayName} maxLength={40} onChange={(e) => setDisplayName(e.target.value)} onBlur={() => displayName.trim() && displayName !== me.display_name && saveProfile({ display_name: displayName.trim() })} />
            </label>
            <fieldset>
              <legend>Avatar colour</legend>
              <div className="swatches">
                {AVATAR_COLOURS.map((c) => (
                  <button key={c} className={`swatch${me.avatar_color === c ? ' on' : ''}`} style={{ background: c }} aria-label={`Avatar colour ${c}`} aria-pressed={me.avatar_color === c} onClick={() => saveProfile({ avatar_color: c })} />
                ))}
              </div>
            </fieldset>
          </div>

          <div className="card span-2">
            <h2>Appearance</h2>
            <p className="muted">Your theme follows you to every device. You can also give any chat its own look from the palette button in that chat.</p>
            <div className="appearance">
              <ThemePreview theme={theme} style={previewVars} />
              <ThemeControls
                value={theme}
                fields={['mode', 'preset', 'bubble', 'wallpaper', 'font', 'textSize', 'density', 'motion']}
                onChange={(patch) => setTheme({ ...theme, ...patch })}
              />
            </div>
          </div>

          <StickerManager userId={me.id} />
          <Security userId={me.id} deviceId={device!.deviceId} publicKey={device!.publicKey} />

          <div className="card">
            <h2>About</h2>
            <div className="brand">
              <Mark size={40} />
              <Wordmark size={30} />
            </div>
            <p className="muted">
              Version {config.version} {isDesktop ? '(desktop)' : '(web)'}. A prototype: please don't rely on it for anything life-critical yet.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function StickerManager({ userId }: { userId: string }) {
  const [list, setList] = useState<LocalSticker[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void listStickers(userId).then(setList);
  }, [userId]);
  const urls = useMemo(() => list.map((s) => URL.createObjectURL(new Blob([s.data], { type: s.mime }))), [list]);
  useEffect(() => () => urls.forEach(URL.revokeObjectURL), [urls]);

  async function importFiles(files: File[]) {
    const added: LocalSticker[] = [];
    for (const f of files) {
      if (!/^image\/(png|webp|gif|jpeg|svg\+xml)$/.test(f.type) || f.size > 2_000_000) continue;
      if (f.type === 'image/svg+xml') continue; // SVG can carry scripts; skip it
      const bmp = await createImageBitmap(f).catch(() => null);
      if (!bmp) continue;
      added.push({ id: crypto.randomUUID(), mime: f.type, data: await f.arrayBuffer(), w: bmp.width, h: bmp.height });
      bmp.close();
    }
    const next = [...list, ...added].slice(0, 200);
    await saveStickers(userId, next);
    setList(next);
    setMsg(added.length ? `Imported ${added.length} sticker${added.length > 1 ? 's' : ''}.` : 'No supported images found (PNG, WebP, GIF or JPEG under 2 MB).');
  }

  async function remove(id: string) {
    const next = list.filter((s) => s.id !== id);
    await saveStickers(userId, next);
    setList(next);
  }

  return (
    <div className="card">
      <h2>Your stickers</h2>
      <p className="muted">Import sticker files saved from other apps (WebP, PNG or GIF, like WhatsApp and Telegram packs). They stay on this device until you send one.</p>
      <button className="btn" onClick={() => input.current?.click()}>
        <Icon name="upload" size={18} /> Import stickers
      </button>
      <input ref={input} type="file" multiple hidden accept="image/png,image/webp,image/gif,image/jpeg" onChange={(e) => void importFiles(Array.from(e.target.files ?? [])).then(() => (e.target.value = ''))} />
      {msg && <p className="tiny muted">{msg}</p>}
      <div className="sticker-grid small">
        {list.map((s, i) => (
          <div key={s.id} className="sticker-tile">
            <img src={urls[i]} alt="" />
            <button className="icon-btn small" aria-label="Remove sticker" onClick={() => remove(s.id)}>
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function Security({ userId, deviceId, publicKey }: { userId: string; deviceId: string; publicKey: string }) {
  const [devices, setDevices] = useState<(DeviceRow & { fp: string })[]>([]);
  const [myFp, setMyFp] = useState('');

  async function load() {
    const rows = await devicesFor([userId], true);
    setDevices(await Promise.all(rows.map(async (d) => ({ ...d, fp: await fingerprint(d.public_key) }))));
    setMyFp(await fingerprint(publicKey));
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function removeDevice(id: string) {
    if (!confirm('Remove this device? It will no longer receive new messages.')) return;
    await supabase.from('devices').delete().eq('id', id);
    await load();
  }

  async function signOut(everywhere: boolean) {
    window.location.hash = '#/';
    await supabase.auth.signOut({ scope: everywhere ? 'global' : 'local' });
  }

  async function forget() {
    if (!confirm('Sign out and delete this device’s keys? Messages already on this device can no longer be read here.')) return;
    await forgetDevice(userId);
    window.location.hash = '#/';
    await supabase.auth.signOut({ scope: 'local' });
  }

  return (
    <div className="card">
      <h2>Privacy and security</h2>
      <p className="muted">This device's key fingerprint:</p>
      <code className="block">{myFp}</code>
      <h3>Your devices</h3>
      <ul className="device-list">
        {devices.map((d) => (
          <li key={d.id}>
            <span>
              <strong>{d.label}</strong>
              {d.id === deviceId && <span className="pill">This device</span>}
              <br />
              <code>{d.fp}</code>
            </span>
            {d.id !== deviceId && (
              <button className="icon-btn small" aria-label={`Remove ${d.label}`} onClick={() => removeDevice(d.id)}>
                <Icon name="trash" size={16} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="stack">
        <button className="btn" onClick={() => signOut(false)}>
          <Icon name="logout" size={18} /> Sign out
        </button>
        <button className="btn" onClick={() => signOut(true)}>
          Sign out everywhere
        </button>
        <button className="btn danger" onClick={forget}>
          Sign out and remove this device
        </button>
      </div>
    </div>
  );
}
