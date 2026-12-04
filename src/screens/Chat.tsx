import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Picker } from '../components/Picker';
import { ThemeControls, ThemePreview } from '../components/ThemeControls';
import { Avatar, dayLabel, Icon, Modal, Spinner } from '../components/ui';
import { clearUnread, conversationName, onNewMessage, refreshConversations, updateLocalSettings, useConversation } from '../lib/conversations';
import { fingerprint, safetyNumber } from '../lib/crypto';
import { getKnown, setKnown, type LocalSticker } from '../lib/keystore';
import { attachmentUrl, decode, devicesFor, sendPayload, uploadImage } from '../lib/messaging';
import { useSession } from '../lib/session';
import { stickerUrl, STICKERS } from '../lib/stickers';
import { supabase } from '../lib/supabase';
import { mergeChatTheme, themeVars, type ChatTheme } from '../lib/theme';
import type { ConversationSummary, Decoded, DeviceRow, MessageRow, Payload } from '../lib/types';

const PAGE = 50;

export function ChatView() {
  const { id } = useParams();
  const { conv, missing } = useConversation(id);
  if (missing)
    return (
      <div className="empty-pane">
        <p>This chat doesn't exist or you're not in it.</p>
        <Link className="btn" to="/">
          Back to chats
        </Link>
      </div>
    );
  if (!conv)
    return (
      <div className="empty-pane">
        <Spinner />
      </div>
    );
  return <ChatInner key={conv.conversation_id} conv={conv} />;
}

interface Item {
  row: MessageRow;
  decoded?: Decoded;
}

function ChatInner({ conv }: { conv: ConversationSummary }) {
  const { profile, device, theme } = useSession();
  const me = profile!;
  const dev = device!;
  const convId = conv.conversation_id;
  const memberIds = useMemo(() => conv.members.map((m) => m.id), [conv.members]);
  const others = conv.members.filter((m) => m.id !== me.id);
  const name = conversationName(conv, me.id);

  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [typing, setTyping] = useState<string | null>(null);
  const [showSafety, setShowSafety] = useState(false);
  const [showTheme, setShowTheme] = useState(false);
  const [deviceNotice, setDeviceNotice] = useState<'changed' | 'new' | null>(null);
  const [dragging, setDragging] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const typingChannel = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const lastTypingSent = useRef(0);

  const chatTheme = useMemo(() => mergeChatTheme(theme, conv.settings?.theme), [theme, conv.settings?.theme]);
  const vars = useMemo(() => themeVars(chatTheme), [chatTheme]);

  const decodeAll = useCallback(
    async (rows: MessageRow[]) => Promise.all(rows.map(async (row) => ({ row, decoded: await decode(row, dev) }))),
    [dev],
  );

  // initial load
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await devicesFor(memberIds, true);
      const { data, error } = await supabase.from('messages').select('*').eq('conversation_id', convId).order('created_at', { ascending: false }).limit(PAGE);
      if (cancelled) return;
      if (error) {
        setError(error.message);
        setLoading(false);
        return;
      }
      const rows = (data as MessageRow[]).reverse();
      setItems(await decodeAll(rows));
      setHasMore(rows.length === PAGE);
      setLoading(false);
      stickToBottom.current = true;
      void supabase.rpc('mark_read', { conv: convId }).then(() => clearUnread(convId));
    })();
    return () => {
      cancelled = true;
    };
  }, [convId, memberIds, decodeAll]);

  // live messages
  useEffect(
    () =>
      onNewMessage(async (m) => {
        if (m.conversation_id !== convId) return;
        const decoded = await decode(m, dev);
        setItems((prev) => (prev.some((i) => i.row.id === m.id) ? prev : [...prev, { row: m, decoded }]));
        if (m.sender_id !== me.id) {
          setTyping(null);
          void supabase.rpc('mark_read', { conv: convId }).then(() => clearUnread(convId));
        }
      }),
    [convId, dev, me.id],
  );

  // typing indicator (ephemeral, never stored)
  useEffect(() => {
    let clear: ReturnType<typeof setTimeout>;
    const ch = supabase
      .channel(`typing:${convId}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const who = conv.members.find((m) => m.id === payload?.u);
        if (!who || who.id === me.id) return;
        setTyping(who.display_name);
        clearTimeout(clear);
        clear = setTimeout(() => setTyping(null), 4000);
      })
      .subscribe();
    typingChannel.current = ch;
    return () => {
      clearTimeout(clear);
      ch.unsubscribe();
    };
  }, [convId, conv.members, me.id]);

  // safety: notice when a contact's devices change (trust on first use)
  useEffect(() => {
    if (conv.is_group || others.length !== 1) return;
    const other = others[0];
    (async () => {
      const devs = await devicesFor([other.id], true);
      const keys = devs.map((d) => d.public_key).sort();
      const known = await getKnown(me.id, other.id);
      if (!known) return setKnown(me.id, other.id, { keys, verified: false });
      if (known.keys.join() !== keys.join()) {
        setDeviceNotice(known.verified ? 'changed' : 'new');
        await setKnown(me.id, other.id, { keys, verified: false });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convId]);

  // keep scrolled to the newest message
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [items, typing]);

  function onScroll() {
    const el = scroller.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }

  async function loadEarlier() {
    const oldest = items[0]?.row.created_at;
    if (!oldest) return;
    const el = scroller.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    const { data } = await supabase.from('messages').select('*').eq('conversation_id', convId).lt('created_at', oldest).order('created_at', { ascending: false }).limit(PAGE);
    const rows = ((data ?? []) as MessageRow[]).reverse();
    const older = await decodeAll(rows);
    stickToBottom.current = false;
    setItems((prev) => [...older, ...prev]);
    setHasMore(rows.length === PAGE);
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - before;
    });
  }

  async function send(payload: Payload) {
    setError(null);
    setSending(true);
    stickToBottom.current = true;
    try {
      const row = await sendPayload(convId, memberIds, dev, payload);
      setItems((prev) => (prev.some((i) => i.row.id === row.id) ? prev : [...prev, { row, decoded: { ok: true, payload } }]));
      void refreshConversations();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    } finally {
      setSending(false);
    }
  }

  async function sendText() {
    const body = text.trim();
    if (!body || sending) return;
    if (body.length > 8000) return setError('That message is too long (8,000 characters max).');
    setText('');
    try {
      await send({ t: 'text', body });
    } catch {
      setText(body);
    }
  }

  async function sendImages(files: File[]) {
    for (const f of files.filter((f) => f.type.startsWith('image/'))) {
      try {
        setSending(true);
        await send(await uploadImage(convId, f));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendText();
    }
  }

  function onType(v: string) {
    setText(v);
    const now = Date.now();
    if (v && now - lastTypingSent.current > 2500) {
      lastTypingSent.current = now;
      void typingChannel.current?.send({ type: 'broadcast', event: 'typing', payload: { u: me.id } });
    }
  }

  function onPaste(e: ClipboardEvent) {
    const files = Array.from(e.clipboardData.files);
    if (files.some((f) => f.type.startsWith('image/'))) {
      e.preventDefault();
      void sendImages(files);
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    void sendImages(Array.from(e.dataTransfer.files));
  }

  async function deleteMessage(id: string) {
    const { error } = await supabase.from('messages').delete().eq('id', id);
    if (error) return setError(error.message);
    setItems((prev) => prev.filter((i) => i.row.id !== id));
    void refreshConversations();
  }

  async function saveChatTheme(t: ChatTheme | undefined) {
    const settings = { ...(conv.settings ?? {}), theme: t };
    if (!t) delete settings.theme;
    updateLocalSettings(convId, settings);
    await supabase.from('conversation_members').update({ settings }).eq('conversation_id', convId).eq('user_id', me.id);
  }

  return (
    <section
      className={`chat${dragging ? ' dragging' : ''}`}
      style={vars}
      aria-label={`Chat with ${name}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <header className="chat-head">
        <Link to="/" className="icon-btn back" aria-label="Back to chats">
          <Icon name="back" size={26} />
        </Link>
        {conv.is_group ? (
          <span className="avatar group" aria-hidden="true">
            <Icon name="users" size={20} />
          </span>
        ) : (
          <Avatar name={name} colour={others[0]?.avatar_color ?? '#C9D1E0'} size={42} />
        )}
        <div className="chat-title">
          <strong className="ellipsis">{name}</strong>
          <button className="e2ee" onClick={() => setShowSafety(true)}>
            <Icon name="lock" size={13} />
            {typing ? `${typing} is typing` : conv.is_group ? `${conv.members.length} people, end-to-end encrypted` : 'End-to-end encrypted'}
          </button>
        </div>
        <button className="icon-btn" onClick={() => setShowTheme(true)} aria-label="Theme for this chat">
          <Icon name="palette" />
        </button>
      </header>

      {deviceNotice && (
        <div className={`banner ${deviceNotice === 'changed' ? 'warn' : ''}`} role="status">
          <Icon name="shield" size={18} />
          <span>
            {deviceNotice === 'changed'
              ? `${name}'s security code changed since you verified it. Check it before sharing anything sensitive.`
              : `${name} added or removed a device.`}
          </span>
          <button className="link" onClick={() => setShowSafety(true)}>
            View
          </button>
          <button className="icon-btn small" aria-label="Dismiss" onClick={() => setDeviceNotice(null)}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <div className="messages chat-surface" data-wallpaper={chatTheme.wallpaper} ref={scroller} onScroll={onScroll} aria-live="polite">
        {loading && (
          <div className="center pad">
            <Spinner />
          </div>
        )}
        {!loading && hasMore && (
          <button className="btn small center-btn" onClick={loadEarlier}>
            Load earlier messages
          </button>
        )}
        {!loading && items.length === 0 && (
          <div className="chat-empty">
            <img src={stickerUrl('hi')!} alt="" width={120} height={120} />
            <p>Say hello. Only you and {conv.is_group ? 'the group' : name} can read what you send.</p>
          </div>
        )}
        {items.map((item, i) => {
          const prev = items[i - 1];
          const next = items[i + 1];
          const newDay = !prev || new Date(prev.row.created_at).toDateString() !== new Date(item.row.created_at).toDateString();
          const mine = item.row.sender_id === me.id;
          const firstOfRun = newDay || prev?.row.sender_id !== item.row.sender_id;
          const lastOfRun = !next || next.row.sender_id !== item.row.sender_id;
          const sender = conv.members.find((m) => m.id === item.row.sender_id);
          return (
            <div key={item.row.id} className="msg-wrap">
              {newDay && <div className="day-chip">{dayLabel(item.row.created_at)}</div>}
              <MessageBubble
                item={item}
                mine={mine}
                last={lastOfRun}
                senderName={conv.is_group && !mine && firstOfRun ? sender?.display_name : undefined}
                onDelete={mine ? () => deleteMessage(item.row.id) : undefined}
              />
            </div>
          );
        })}
        {typing && (
          <div className="typing" aria-label={`${typing} is typing`}>
            <span />
            <span />
            <span />
          </div>
        )}
      </div>

      {picker && (
        <Picker
          userId={me.id}
          onSticker={(sid) => {
            setPicker(false);
            void send({ t: 'sticker', id: sid });
          }}
          onLocalSticker={(s: LocalSticker) => {
            setPicker(false);
            void uploadImage(convId, new Blob([s.data], { type: s.mime }), true).then(send).catch((e) => setError(String(e?.message ?? e)));
          }}
          onGif={(g) => {
            setPicker(false);
            void send({ t: 'gif', url: g.url, w: g.w, h: g.h, title: g.title });
          }}
        />
      )}

      {error && (
        <p className="error-text composer-error" role="alert">
          {error}
        </p>
      )}

      <div className="composer">
        <button className="icon-btn round" onClick={() => fileInput.current?.click()} aria-label="Send a photo">
          <Icon name="image" />
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void sendImages(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <div className="composer-box">
          <label className="sr-only" htmlFor="composer-input">
            Message
          </label>
          <textarea
            id="composer-input"
            rows={1}
            placeholder="Message"
            value={text}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={onKey}
            onPaste={onPaste}
            maxLength={8000}
          />
          <button className={`gif-toggle${picker ? ' on' : ''}`} onClick={() => setPicker((p) => !p)} aria-label="Stickers and GIFs" aria-expanded={picker}>
            <Icon name="smile" />
          </button>
        </div>
        <button className="icon-btn round send" onClick={sendText} disabled={!text.trim() || sending} aria-label="Send">
          {sending ? <Spinner label="Sending" /> : <Icon name="send" />}
        </button>
      </div>

      {showSafety && <SafetyModal conv={conv} onClose={() => setShowSafety(false)} onVerified={() => setDeviceNotice(null)} />}
      {showTheme && (
        <Modal title="Theme for this chat" onClose={() => setShowTheme(false)}>
          <p className="muted">Only you see this. It changes how this chat looks on your devices.</p>
          <ThemePreview theme={chatTheme} style={vars} />
          <ThemeControls
            value={chatTheme}
            fields={['preset', 'bubble', 'wallpaper']}
            onChange={(patch) => {
              const next: ChatTheme = { ...(conv.settings?.theme ?? {}) };
              for (const k of ['preset', 'accent', 'accent2', 'bubble', 'wallpaper'] as const) if (k in patch) (next as Record<string, unknown>)[k] = patch[k];
              void saveChatTheme(next);
            }}
          />
          <button className="btn" onClick={() => void saveChatTheme(undefined)}>
            Use my default theme
          </button>
        </Modal>
      )}
    </section>
  );
}

function MessageBubble({ item, mine, last, senderName, onDelete }: { item: Item; mine: boolean; last: boolean; senderName?: string; onDelete?: () => void }) {
  const d = item.decoded;
  const time = new Date(item.row.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const side = mine ? 'out' : 'in';

  if (!d || !d.ok) {
    return (
      <div className={`bubble ${side} locked${last ? ' tail' : ''}`}>
        <Icon name="lock" size={14} />
        <em>{d && !d.ok && d.reason === 'not-for-device' ? 'Sent before this device was added, so it can’t be read here.' : 'This message couldn’t be decrypted.'}</em>
      </div>
    );
  }

  const p = d.payload;
  const actions = onDelete && (
    <button
      className="msg-action"
      aria-label="Delete for everyone"
      onClick={() => {
        if (confirm('Delete this message for everyone?')) onDelete();
      }}
    >
      <Icon name="trash" size={15} />
    </button>
  );

  if (p.t === 'sticker' || (p.t === 'image' && p.sticker)) {
    const label = p.t === 'sticker' ? STICKERS.find((s) => s.id === p.id)?.label ?? 'Sticker' : 'Sticker';
    return (
      <div className={`sticker-msg ${side}`}>
        {senderName && <span className="sender">{senderName}</span>}
        {p.t === 'sticker' ? <img src={stickerUrl(p.id) ?? ''} alt={label} width={140} height={140} /> : <AttachmentImage p={p} sticker />}
        <span className="meta">
          {actions}
          {time}
        </span>
      </div>
    );
  }

  return (
    <div className={`bubble ${side}${last ? ' tail' : ''}${p.t !== 'text' ? ' media' : ''}`}>
      {senderName && <span className="sender">{senderName}</span>}
      {p.t === 'text' && <span className="body">{p.body}</span>}
      {p.t === 'gif' && <img className="gif" src={p.url} alt={p.title || 'GIF'} referrerPolicy="no-referrer" style={{ aspectRatio: `${p.w} / ${p.h}` }} />}
      {p.t === 'image' && <AttachmentImage p={p} />}
      <span className="meta">
        {actions}
        {time}
      </span>
    </div>
  );
}

function AttachmentImage({ p, sticker }: { p: Extract<Payload, { t: 'image' }>; sticker?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    attachmentUrl(p)
      .then((u) => live && setUrl(u))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [p]);
  if (failed) return <em className="muted">Photo unavailable</em>;
  const style = sticker ? { width: 140, height: 140, objectFit: 'contain' as const } : { aspectRatio: `${p.w} / ${p.h}` };
  if (!url) return <span className="img-placeholder" style={style} aria-label="Decrypting photo" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="img-link">
      <img src={url} alt={sticker ? 'Sticker' : 'Photo'} style={style} />
    </a>
  );
}

function SafetyModal({ conv, onClose, onVerified }: { conv: ConversationSummary; onClose: () => void; onVerified: () => void }) {
  const { profile, device } = useSession();
  const me = profile!;
  const others = conv.members.filter((m) => m.id !== me.id);
  const [number, setNumber] = useState<string | null>(null);
  const [theirDevices, setTheirDevices] = useState<(DeviceRow & { fp: string })[]>([]);
  const [myFp, setMyFp] = useState('');
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    (async () => {
      setMyFp(await fingerprint(device!.publicKey));
      if (conv.is_group || others.length !== 1) return;
      const mine = await devicesFor([me.id], true);
      const theirs = await devicesFor([others[0].id], true);
      setNumber(await safetyNumber(mine.map((d) => d.public_key), theirs.map((d) => d.public_key)));
      setTheirDevices(await Promise.all(theirs.map(async (d) => ({ ...d, fp: await fingerprint(d.public_key) }))));
      setVerified(Boolean((await getKnown(me.id, others[0].id))?.verified));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function markVerified() {
    const keys = theirDevices.map((d) => d.public_key).sort();
    await setKnown(me.id, others[0].id, { keys, verified: true });
    setVerified(true);
    onVerified();
  }

  return (
    <Modal title="Encryption" onClose={onClose}>
      <p>
        Messages in this chat are encrypted on your device and can only be opened on the devices listed here. Glyde's server stores them scrambled and can't read them.
      </p>
      {number && (
        <>
          <h3>Safety number with {others[0].display_name}</h3>
          <p className="muted">Compare this with what {others[0].display_name} sees, in person or on a call. If it matches, nobody is in the middle.</p>
          <div className="safety-number" aria-label="Safety number">
            {number.split(' ').map((g, i) => (
              <span key={i}>{g}</span>
            ))}
          </div>
          {verified ? (
            <p className="ok-text">
              <Icon name="check" size={16} /> You've verified this safety number.
            </p>
          ) : (
            <button className="btn primary" onClick={markVerified}>
              Mark as verified
            </button>
          )}
          <h3>{others[0].display_name}'s devices</h3>
          <ul className="device-list">
            {theirDevices.map((d) => (
              <li key={d.id}>
                <strong>{d.label}</strong>
                <code>{d.fp}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      {conv.is_group && <p className="muted">Each message is encrypted separately for every member's devices ({conv.members.length} people).</p>}
      <h3>This device</h3>
      <code className="block">{myFp}</code>
      <p className="tiny muted">
        Protocol glyde-e2ee-v1: ECDH P-256, HKDF-SHA-256 and AES-256-GCM, with a fresh key for every message. Forward secrecy arrives with the planned move to MLS.
      </p>
    </Modal>
  );
}
