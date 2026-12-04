import { HashRouter, Navigate, Route, Routes, useMatch } from 'react-router-dom';
import { Mark, Spinner, Wordmark } from './components/ui';
import { isConfigured } from './lib/config';
import { SessionProvider, useSession } from './lib/session';
import { AuthScreen, NewPasswordScreen } from './screens/Auth';
import { ChatList } from './screens/ChatList';
import { ChatView } from './screens/Chat';
import { NewChat } from './screens/NewChat';
import { Settings } from './screens/Settings';

export function App() {
  if (!isConfigured) return <NotConfigured />;
  return (
    <SessionProvider>
      <HashRouter>
        <Gate />
      </HashRouter>
    </SessionProvider>
  );
}

function Gate() {
  const { session, loading, profile, device, deviceError, recovering } = useSession();
  if (recovering) return <NewPasswordScreen />;
  if (!session) return <AuthScreen />;
  if (loading || !profile || (!device && !deviceError)) return <Splash text="Unlocking your keys" />;
  if (deviceError) return <Splash text={`Could not set up this device: ${deviceError}`} error />;
  return <Shell />;
}

function Shell() {
  const inChat = useMatch('/c/:id');
  const inNew = useMatch('/new');
  const inSettings = useMatch('/settings');
  const detailOpen = Boolean(inChat || inNew || inSettings);
  return (
    <div className={`shell${detailOpen ? ' detail-open' : ''}`}>
      <aside className="sidebar">
        <ChatList />
      </aside>
      <main className="detail">
        <Routes>
          <Route path="/" element={<EmptyPane />} />
          <Route path="/c/:id" element={<ChatView />} />
          <Route path="/new" element={<NewChat />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

function EmptyPane() {
  return (
    <div className="empty-pane">
      <Mark size={96} />
      <Wordmark size={44} />
      <p>Pick a chat or start a new one. Every message is encrypted on your device before it leaves.</p>
    </div>
  );
}

export function Splash({ text, error }: { text: string; error?: boolean }) {
  return (
    <div className="splash">
      <Mark size={88} />
      {!error && <Spinner />}
      <p className={error ? 'error-text' : ''}>{text}</p>
      {error && (
        <button className="btn" onClick={() => location.reload()}>
          Try again
        </button>
      )}
    </div>
  );
}

function NotConfigured() {
  return (
    <div className="splash">
      <Mark size={88} />
      <Wordmark size={40} />
      <p>This build isn't connected to a backend yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.production and rebuild.</p>
    </div>
  );
}
