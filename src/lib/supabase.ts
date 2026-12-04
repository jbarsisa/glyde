import { createClient } from '@supabase/supabase-js';
import { config, isConfigured } from './config';

export const supabase = createClient(
  isConfigured ? config.supabaseUrl : 'https://not-configured.supabase.co',
  isConfigured ? config.supabaseKey : 'not-configured',
  {
    auth: {
      flowType: 'pkce', // email links come back as ?code=..., which plays well with hash routing
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: { params: { eventsPerSecond: 10 } },
  },
);
