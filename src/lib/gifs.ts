import { config } from './config';

export interface GifResult {
  id: string;
  url: string; // the file sent in the message
  preview: string; // smaller file for the picker
  w: number;
  h: number;
  title: string;
}

export const gifsEnabled = Boolean(config.klipyKey);

// KLIPY returns each item with a `file` object holding several sizes and formats.
// The parser below is deliberately forgiving about the exact shape.
function pick(file: any, sizes: string[]): { url: string; width?: number; height?: number } | null {
  if (!file || typeof file !== 'object') return null;
  for (const s of sizes) {
    const entry = file[s];
    if (!entry) continue;
    for (const f of ['webp', 'gif', 'mp4']) {
      if (f === 'mp4') continue; // the chat shows images only
      const v = entry[f];
      if (v?.url) return v;
    }
    if (entry.url) return entry;
  }
  return null;
}

function parse(json: any): GifResult[] {
  const list: any[] = json?.data?.data ?? json?.data ?? json?.results ?? [];
  if (!Array.isArray(list)) return [];
  const out: GifResult[] = [];
  for (const item of list) {
    const file = item.file ?? item.files ?? item.media_formats ?? item;
    const main = pick(file, ['md', 'hd', 'sm', 'gif', 'tinygif']);
    const small = pick(file, ['sm', 'xs', 'md', 'tinygif', 'gif']) ?? main;
    if (!main?.url || !/^https:\/\//.test(main.url)) continue;
    out.push({
      id: String(item.id ?? item.slug ?? main.url),
      url: main.url,
      preview: small?.url ?? main.url,
      w: Number(main.width) || 300,
      h: Number(main.height) || 200,
      title: String(item.title ?? ''),
    });
  }
  return out;
}

export async function searchGifs(query: string, customerId: string, signal?: AbortSignal): Promise<GifResult[]> {
  if (!gifsEnabled) return [];
  const base = `https://api.klipy.com/api/v1/${encodeURIComponent(config.klipyKey)}/gifs`;
  const params = new URLSearchParams({ per_page: '24', customer_id: customerId, locale: 'en_GB' });
  const url = query.trim() ? `${base}/search?${params}&q=${encodeURIComponent(query.trim())}` : `${base}/trending?${params}`;
  const res = await fetch(url, { signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
  if (!res.ok) throw new Error(`GIF search failed (${res.status})`);
  return parse(await res.json());
}
