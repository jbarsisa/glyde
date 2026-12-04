// Glyde's own sticker pack: the slanted bubble character in a few moods. Original artwork, drawn in code.

type Face = 'happy' | 'laugh' | 'love' | 'wow' | 'sad' | 'sleepy' | 'wink' | 'cool';

interface Def {
  id: string;
  label: string;
  colour: string;
  face: Face;
  word?: string;
  extra?: 'trails' | 'confetti' | 'lock' | 'tear' | 'zzz';
}

const NIGHT = '#0B0F19';

export const STICKERS: Def[] = [
  { id: 'hi', label: 'Hi', colour: '#00E5FF', face: 'happy', word: 'hi!' },
  { id: 'lol', label: 'LOL', colour: '#7CFF6B', face: 'laugh', word: 'lol' },
  { id: 'love', label: 'Love it', colour: '#FF5C8A', face: 'love' },
  { id: 'wow', label: 'Wow', colour: '#F5C451', face: 'wow', word: 'wow' },
  { id: 'omw', label: 'On my way', colour: '#00E5FF', face: 'cool', word: 'omw', extra: 'trails' },
  { id: 'thanks', label: 'Thanks', colour: '#C77DFF', face: 'happy', word: 'thanks!' },
  { id: 'sad', label: 'Sad', colour: '#3B82F6', face: 'sad', extra: 'tear' },
  { id: 'yes', label: 'Yes', colour: '#34D399', face: 'wink', word: 'yes!' },
  { id: 'nope', label: 'Nope', colour: '#FF7A59', face: 'sad', word: 'nope' },
  { id: 'sleepy', label: 'Sleepy', colour: '#C9D1E0', face: 'sleepy', extra: 'zzz' },
  { id: 'party', label: 'Party', colour: '#F5C451', face: 'laugh', extra: 'confetti' },
  { id: 'secret', label: 'Secret', colour: '#7CFF6B', face: 'wink', word: 'shh', extra: 'lock' },
];

function face(f: Face): string {
  const s = `stroke="${NIGHT}" stroke-width="4" stroke-linecap="round" fill="none"`;
  const eye = (x: number) => `<circle cx="${x}" cy="50" r="5" fill="${NIGHT}"/>`;
  switch (f) {
    case 'happy':
      return eye(52) + eye(76) + `<path d="M52 64 Q64 76 76 64" ${s}/>`;
    case 'laugh':
      return `<path d="M46 52 L52 46 L58 52" ${s}/><path d="M70 52 L76 46 L82 52" ${s}/><path d="M50 62 Q64 82 78 62 Z" fill="${NIGHT}"/>`;
    case 'love': {
      const heart = (x: number) => `<path d="M${x} 56 l-8 -8 a5 5 0 0 1 8 -6 a5 5 0 0 1 8 6 z" fill="#B0103A"/>`;
      return heart(52) + heart(76) + `<path d="M54 66 Q64 74 74 66" ${s}/>`;
    }
    case 'wow':
      return eye(52) + eye(76) + `<ellipse cx="64" cy="68" rx="6" ry="8" fill="${NIGHT}"/>`;
    case 'sad':
      return eye(52) + eye(76) + `<path d="M54 72 Q64 62 74 72" ${s}/>`;
    case 'sleepy':
      return `<path d="M46 52 Q52 56 58 52" ${s}/><path d="M70 52 Q76 56 82 52" ${s}/><circle cx="64" cy="68" r="4" fill="${NIGHT}"/>`;
    case 'wink':
      return eye(52) + `<path d="M70 50 L82 50" ${s}/><path d="M52 64 Q64 76 76 64" ${s}/>`;
    case 'cool':
      return `<path d="M42 44 H86 V50 Q84 58 74 58 Q66 58 65 50 H63 Q62 58 54 58 Q44 58 42 50 Z" fill="${NIGHT}"/><path d="M54 68 Q64 74 74 68" ${s}/>`;
  }
}

function extra(d: Def): string {
  switch (d.extra) {
    case 'trails':
      return `<g stroke-linecap="round" stroke-width="6"><line x1="6" y1="40" x2="22" y2="40" stroke="#7CFF6B"/><line x1="2" y1="54" x2="20" y2="54" stroke="${d.colour}"/><line x1="8" y1="68" x2="18" y2="68" stroke="#C9D1E0"/></g>`;
    case 'confetti':
      return ['#FF5C8A,14,20', '#00E5FF,104,16', '#7CFF6B,110,52', '#C77DFF,10,62', '#FF7A59,98,90']
        .map((v) => v.split(','))
        .map(([c, x, y]) => `<rect x="${x}" y="${y}" width="8" height="8" rx="2" fill="${c}" transform="rotate(25 ${x} ${y})"/>`)
        .join('');
    case 'tear':
      return `<path d="M82 58 q-5 8 0 11 q5 -3 0 -11 z" fill="#9FD8FF"/>`;
    case 'zzz':
      return `<text x="94" y="30" font-family="Syne, sans-serif" font-weight="800" font-size="18" fill="${d.colour}">z</text><text x="104" y="18" font-family="Syne, sans-serif" font-weight="800" font-size="13" fill="${d.colour}">z</text>`;
    case 'lock':
      return `<g transform="translate(92 70)"><path d="M6 10 V6 a8 8 0 0 1 16 0 V10" fill="none" stroke="${NIGHT}" stroke-width="4"/><rect x="0" y="9" width="28" height="22" rx="5" fill="${NIGHT}"/><circle cx="14" cy="20" r="3.5" fill="${d.colour}"/></g>`;
    default:
      return '';
  }
}

export function stickerSvg(d: Def): string {
  const word = d.word
    ? `<text x="64" y="116" text-anchor="middle" font-family="Syne, sans-serif" font-style="italic" font-weight="800" font-size="22" fill="${d.colour}" stroke="${NIGHT}" stroke-width="5" paint-order="stroke">${d.word}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">${extra(d)}<g transform="skewX(-10)"><rect x="34" y="22" width="80" height="64" rx="20" fill="${d.colour}" stroke="${NIGHT}" stroke-width="4"/></g><path d="M38 80 L28 102 L56 84" fill="${d.colour}" stroke="${NIGHT}" stroke-width="4" stroke-linejoin="round"/><rect x="36" y="74" width="22" height="10" fill="${d.colour}"/>${face(d.face)}${word}</svg>`;
}

const urls = new Map<string, string>();
export function stickerUrl(id: string): string | null {
  const d = STICKERS.find((s) => s.id === id);
  if (!d) return null;
  if (!urls.has(id)) urls.set(id, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stickerSvg(d))}`);
  return urls.get(id)!;
}
