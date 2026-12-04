import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// The Content Security Policy only lets the app talk to its own backend (and KLIPY for GIFs).
function cspConnect(env: Record<string, string>): Plugin {
  const sources = new Set<string>();
  if (env.VITE_SUPABASE_URL) {
    const u = new URL(env.VITE_SUPABASE_URL);
    sources.add(u.origin);
    sources.add(`${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}`);
  }
  if (env.VITE_KLIPY_KEY) sources.add('https://api.klipy.com');
  return {
    name: 'glyde-csp',
    transformIndexHtml: (html) => html.replace('%GLYDE_CONNECT_SRC%', [...sources].join(' ')),
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    // Relative base so the same build works on GitHub Pages (/glyde/) and inside the desktop app.
    base: './',
    plugins: [react(), cspConnect(env)],
    build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 700 },
    server: { port: 5173, strictPort: true },
    test: { environment: 'node', include: ['tests/**/*.test.ts'] },
  } as any;
});
