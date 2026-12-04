const env = import.meta.env;

export const config = {
  supabaseUrl: (env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '',
  supabaseKey: (env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '',
  /** Public web address, used for email links (sign-up confirmation, password reset). */
  siteUrl: (env.VITE_SITE_URL as string | undefined)?.trim() ?? '',
  klipyKey: (env.VITE_KLIPY_KEY as string | undefined)?.trim() ?? '',
  version: '0.1.0',
};

export const isConfigured = Boolean(config.supabaseUrl && config.supabaseKey);

/** True inside the macOS / Windows desktop app. */
export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Where email links should send people back to. */
export function redirectUrl(): string {
  if (!isDesktop && /^https?:$/.test(window.location.protocol)) {
    return window.location.origin + window.location.pathname;
  }
  return config.siteUrl || window.location.origin;
}
