import { useEffect, useMemo, useState } from 'react';
import { gifsEnabled, searchGifs, type GifResult } from '../lib/gifs';
import { listStickers, type LocalSticker } from '../lib/keystore';
import { STICKERS, stickerUrl } from '../lib/stickers';
import { Spinner } from './ui';

function gifCustomerId() {
  // A random id per device (not your account), which KLIPY asks for to personalise results.
  let id = localStorage.getItem('glyde.gifid');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('glyde.gifid', id);
  }
  return id;
}

export function Picker({
  userId,
  onSticker,
  onLocalSticker,
  onGif,
}: {
  userId: string;
  onSticker: (id: string) => void;
  onLocalSticker: (s: LocalSticker) => void;
  onGif: (g: GifResult) => void;
}) {
  const [tab, setTab] = useState<'stickers' | 'gifs'>('stickers');
  const [mine, setMine] = useState<LocalSticker[]>([]);
  const [q, setQ] = useState('');
  const [gifs, setGifs] = useState<GifResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void listStickers(userId).then(setMine);
  }, [userId]);

  const mineUrls = useMemo(() => mine.map((s) => ({ s, url: URL.createObjectURL(new Blob([s.data], { type: s.mime })) })), [mine]);
  useEffect(() => () => mineUrls.forEach((m) => URL.revokeObjectURL(m.url)), [mineUrls]);

  useEffect(() => {
    if (tab !== 'gifs' || !gifsEnabled) return;
    const ctrl = new AbortController();
    setBusy(true);
    setErr(null);
    const t = setTimeout(() => {
      searchGifs(q, gifCustomerId(), ctrl.signal)
        .then(setGifs)
        .catch((e) => {
          if (!ctrl.signal.aborted) setErr(e instanceof Error ? e.message : String(e));
        })
        .finally(() => setBusy(false));
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, tab]);

  return (
    <div className="picker" role="dialog" aria-label="Stickers and GIFs">
      <div className="tabs small">
        <button type="button" className={tab === 'stickers' ? 'on' : ''} onClick={() => setTab('stickers')}>
          Stickers
        </button>
        <button type="button" className={tab === 'gifs' ? 'on' : ''} onClick={() => setTab('gifs')}>
          GIFs
        </button>
      </div>
      {tab === 'stickers' && (
        <div className="picker-scroll">
          <div className="picker-label">Glyde</div>
          <div className="sticker-grid">
            {STICKERS.map((s) => (
              <button type="button" key={s.id} className="sticker-btn" onClick={() => onSticker(s.id)} aria-label={`Send ${s.label} sticker`}>
                <img src={stickerUrl(s.id)!} alt="" />
              </button>
            ))}
          </div>
          <div className="picker-label">Your stickers</div>
          {mineUrls.length === 0 ? (
            <p className="tiny muted pad-x">Import stickers from your other apps in Settings, then they'll appear here.</p>
          ) : (
            <div className="sticker-grid">
              {mineUrls.map(({ s, url }) => (
                <button type="button" key={s.id} className="sticker-btn" onClick={() => onLocalSticker(s)} aria-label="Send your sticker">
                  <img src={url} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {tab === 'gifs' && (
        <div className="picker-scroll">
          {!gifsEnabled ? (
            <p className="muted pad-x">GIF search switches on once a KLIPY API key is added to this build.</p>
          ) : (
            <>
              <input className="picker-search" placeholder="Search GIFs" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search GIFs" />
              {busy && (
                <div className="center pad">
                  <Spinner />
                </div>
              )}
              {err && <p className="error-text pad-x">{err}</p>}
              <div className="gif-grid">
                {gifs.map((g) => (
                  <button type="button" key={g.id} className="gif-btn" onClick={() => onGif(g)} aria-label={g.title || 'Send GIF'}>
                    <img src={g.preview} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  </button>
                ))}
              </div>
              <p className="tiny muted pad-x">Powered by KLIPY</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
