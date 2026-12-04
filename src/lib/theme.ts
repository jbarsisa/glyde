// Glyde theme engine: every visual choice is a token, so switching themes is one CSS variable update.

export type Mode = 'dark' | 'light' | 'oled';
export type BubbleShape = 'round' | 'soft' | 'square' | 'pill';
export type FontChoice = 'inter' | 'rounded' | 'serif' | 'readable';
export type Wallpaper = 'none' | 'dots' | 'grid' | 'waves' | 'glow' | 'stripes';
export type Density = 'compact' | 'comfy';

export interface Theme {
  mode: Mode;
  preset: string;
  accent: string;
  accent2: string;
  bubble: BubbleShape;
  font: FontChoice;
  textSize: number; // px, message text
  density: Density;
  wallpaper: Wallpaper;
  reduceMotion: boolean;
}

/** A per-chat override. Anything left out falls back to the global theme. */
export type ChatTheme = Partial<Pick<Theme, 'preset' | 'accent' | 'accent2' | 'bubble' | 'wallpaper'>>;

export const PRESETS: { id: string; name: string; accent: string; accent2: string }[] = [
  { id: 'glyde', name: 'Glyde', accent: '#00E5FF', accent2: '#7CFF6B' },
  { id: 'sunset', name: 'Sunset', accent: '#FF7A59', accent2: '#FFD166' },
  { id: 'orchid', name: 'Orchid', accent: '#C77DFF', accent2: '#7AE7C7' },
  { id: 'forest', name: 'Forest', accent: '#34D399', accent2: '#A3E635' },
  { id: 'ocean', name: 'Ocean', accent: '#3B82F6', accent2: '#22D3EE' },
  { id: 'rose', name: 'Rose', accent: '#FF5C8A', accent2: '#FFB4C8' },
  { id: 'gold', name: 'Gold', accent: '#F5C451', accent2: '#FF8A3D' },
  { id: 'mono', name: 'Mono', accent: '#E5E7EB', accent2: '#9CA3AF' },
];

export const DEFAULT_THEME: Theme = {
  mode: 'dark',
  preset: 'glyde',
  accent: '#00E5FF',
  accent2: '#7CFF6B',
  bubble: 'round',
  font: 'inter',
  textSize: 16,
  density: 'comfy',
  wallpaper: 'none',
  reduceMotion: false,
};

const BASES: Record<Mode, Record<string, string>> = {
  dark: {
    bg: '#0B0F19', surface: '#1A1E28', raised: '#292E38', border: '#3E424C',
    text: '#F7F9FC', text2: '#C9D1E0', bubbleIn: '#292E38', onBubbleIn: '#F7F9FC', verified: '#7CFF6B', danger: '#FF4D6A',
  },
  oled: {
    bg: '#000000', surface: '#0B0F19', raised: '#1A1E28', border: '#292E38',
    text: '#F7F9FC', text2: '#C9D1E0', bubbleIn: '#1A1E28', onBubbleIn: '#F7F9FC', verified: '#7CFF6B', danger: '#FF4D6A',
  },
  light: {
    bg: '#F7F9FC', surface: '#FFFFFF', raised: '#E7E9ED', border: '#D1D4D8',
    text: '#0B0F19', text2: '#595D66', bubbleIn: '#E7E9ED', onBubbleIn: '#0B0F19', verified: '#2E5739', danger: '#C0263F',
  },
};

const FONTS: Record<FontChoice, string> = {
  inter: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  rounded: "'Nunito', 'Inter', system-ui, sans-serif",
  serif: "'Fraunces', Georgia, serif",
  readable: "'Atkinson Hyperlegible', 'Inter', system-ui, sans-serif",
};

const RADII: Record<BubbleShape, [string, string]> = {
  // [general radius, the corner nearest the sender]
  round: ['20px', '6px'],
  soft: ['14px', '14px'],
  square: ['6px', '2px'],
  pill: ['26px', '26px'],
};

// ---------- colour helpers ----------
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}
function luminance(hex: string) {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = hexToRgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
/** Night or white, whichever reads better on the given colour. */
export function onColour(hex: string) {
  return contrast(hex, '#0B0F19') >= contrast(hex, '#FFFFFF') ? '#0B0F19' : '#FFFFFF';
}
function mixHex(a: string, b: string, t: number) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return '#' + A.map((v, i) => Math.round((v + (B[i] - v) * t) * 255).toString(16).padStart(2, '0')).join('');
}
/** On light backgrounds a bright accent is darkened until text and icons in it stay readable. */
function readableAccent(accent: string, bg: string) {
  let c = accent;
  for (let i = 0; i < 12 && contrast(c, bg) < 4.5; i++) c = mixHex(c, '#0B0F19', 0.12);
  return c;
}
export const isHex = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s);

export function normaliseTheme(t: Partial<Theme> | null | undefined): Theme {
  const out = { ...DEFAULT_THEME, ...(t ?? {}) } as Theme;
  if (!isHex(out.accent)) out.accent = DEFAULT_THEME.accent;
  if (!isHex(out.accent2)) out.accent2 = DEFAULT_THEME.accent2;
  if (!(out.mode in BASES)) out.mode = 'dark';
  if (!(out.font in FONTS)) out.font = 'inter';
  if (!(out.bubble in RADII)) out.bubble = 'round';
  out.textSize = Math.min(22, Math.max(13, Number(out.textSize) || 16));
  return out;
}

export function mergeChatTheme(base: Theme, chat?: ChatTheme): Theme {
  if (!chat) return base;
  const clean: Partial<Theme> = {};
  if (isHex(chat.accent)) clean.accent = chat.accent;
  if (isHex(chat.accent2)) clean.accent2 = chat.accent2;
  if (chat.bubble && chat.bubble in RADII) clean.bubble = chat.bubble;
  if (chat.wallpaper) clean.wallpaper = chat.wallpaper;
  if (chat.preset) clean.preset = chat.preset;
  return { ...base, ...clean };
}

/** The CSS custom properties for a theme. Apply to :root or to one chat pane. */
export function themeVars(t: Theme): Record<string, string> {
  const b = BASES[t.mode];
  const [r, tail] = RADII[t.bubble];
  const ui = t.mode === 'light' ? readableAccent(t.accent, b.bg) : t.accent;
  return {
    '--bg': b.bg,
    '--surface': b.surface,
    '--raised': b.raised,
    '--border': b.border,
    '--text': b.text,
    '--text-2': b.text2,
    '--accent': t.accent,
    '--accent-ui': ui, // accent used for icons and text on the background
    '--accent-2': t.accent2,
    '--on-accent': onColour(t.accent),
    '--bubble-in': b.bubbleIn,
    '--on-bubble-in': b.onBubbleIn,
    '--bubble-out': t.accent,
    '--on-bubble-out': onColour(t.accent),
    '--bubble-r': r,
    '--bubble-tail': tail,
    '--verified': b.verified,
    '--danger': b.danger,
    '--font-ui': FONTS[t.font],
    '--msg-size': `${t.textSize}px`,
    '--gap': t.density === 'compact' ? '3px' : '8px',
    '--pad-y': t.density === 'compact' ? '7px' : '10px',
    '--wallpaper': wallpaperCss(t),
    '--wallpaper-size': t.wallpaper === 'dots' ? '22px 22px' : t.wallpaper === 'grid' ? '28px 28px' : t.wallpaper === 'stripes' ? '24px 24px' : t.wallpaper === 'waves' ? '120px 40px' : 'auto',
    'color-scheme': t.mode === 'light' ? 'light' : 'dark',
  };
}

function wallpaperCss(t: Theme): string {
  const a = t.accent;
  const a2 = t.accent2;
  const faint = t.mode === 'light' ? '22' : '1f';
  switch (t.wallpaper) {
    case 'dots':
      return `radial-gradient(${a}${faint} 1.5px, transparent 1.6px)`;
    case 'grid':
      return `linear-gradient(${a}${faint} 1px, transparent 1px), linear-gradient(90deg, ${a}${faint} 1px, transparent 1px)`;
    case 'stripes':
      return `repeating-linear-gradient(135deg, ${a2}${faint} 0 2px, transparent 2px 12px)`;
    case 'glow':
      return `radial-gradient(60% 50% at 15% 10%, ${a}26, transparent 70%), radial-gradient(50% 45% at 90% 85%, ${a2}22, transparent 70%)`;
    case 'waves': {
      const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='120' height='40'><path d='M0 20 Q30 0 60 20 T120 20' fill='none' stroke='${a}' stroke-opacity='0.14' stroke-width='2'/></svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }
    default:
      return 'none';
  }
}

export function applyRootTheme(t: Theme) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(themeVars(t))) root.style.setProperty(k, v);
  root.dataset.reduceMotion = String(t.reduceMotion);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BASES[t.mode].surface);
  try {
    localStorage.setItem('glyde.theme', JSON.stringify(t));
  } catch {
    /* storage can be unavailable in private modes */
  }
}

export function cachedTheme(): Theme {
  try {
    return normaliseTheme(JSON.parse(localStorage.getItem('glyde.theme') || 'null'));
  } catch {
    return DEFAULT_THEME;
  }
}
