import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ensureDevice, type LocalDevice } from './keystore';
import { supabase } from './supabase';
import { applyRootTheme, cachedTheme, normaliseTheme, type Theme } from './theme';
import type { Profile } from './types';

interface Ctx {
  session: Session | null;
  profile: Profile | null;
  device: LocalDevice | null;
  theme: Theme;
  loading: boolean;
  deviceError: string | null;
  recovering: boolean;
  setRecovering: (v: boolean) => void;
  setTheme: (t: Theme, save?: boolean) => void;
  refreshProfile: () => Promise<void>;
}

const SessionContext = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [device, setDevice] = useState<LocalDevice | null>(null);
  const [theme, setThemeState] = useState<Theme>(cachedTheme);
  const [loading, setLoading] = useState(true);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    applyRootTheme(theme);
  }, [theme]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      setSession(s);
      if (!s) {
        setProfile(null);
        setDevice(null);
        setLoading(false);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
    if (data) {
      setProfile(data as Profile);
      setThemeState(normaliseTheme((data as Profile).theme));
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      await refreshProfile();
      try {
        const dev = await ensureDevice(userId);
        if (!cancelled) {
          setDevice(dev);
          setDeviceError(null);
        }
      } catch (e) {
        if (!cancelled) setDeviceError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, refreshProfile]);

  // Saves are debounced so dragging a slider doesn't send a request per pixel.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setTheme = useCallback(
    (t: Theme, save = true) => {
      setThemeState(t);
      if (!save || !userId) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        void supabase.from('profiles').update({ theme: t }).eq('id', userId).then(({ error }) => {
          if (error) console.warn('Could not save theme', error.message);
        });
      }, 400);
    },
    [userId],
  );

  const value = useMemo(
    () => ({ session, profile, device, theme, loading, deviceError, recovering, setRecovering, setTheme, refreshProfile }),
    [session, profile, device, theme, loading, deviceError, recovering, setTheme, refreshProfile],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession outside provider');
  return ctx;
}
