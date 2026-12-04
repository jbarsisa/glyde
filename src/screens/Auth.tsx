import { useEffect, useState, type FormEvent } from 'react';
import { Mark, Wordmark } from '../components/ui';
import { redirectUrl } from '../lib/config';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';

type Mode = 'signin' | 'signup' | 'reset' | 'sent';

// What came back in the address bar from an email link, read once at start-up.
const initialParams = new URLSearchParams(window.location.search);
const cameFromEmail = initialParams.has('code');
const linkError = initialParams.get('error_description');
if (cameFromEmail || linkError) {
  // Let Supabase read the code first, then tidy the address bar.
  setTimeout(() => history.replaceState(null, '', window.location.pathname + window.location.hash), 1500);
}

function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (!/[a-z]/i.test(pw) || !/[0-9\W_]/.test(pw)) return 'Mix letters with numbers or symbols.';
  return null;
}

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [nameState, setNameState] = useState<'idle' | 'checking' | 'free' | 'taken' | 'invalid'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(linkError);
  const [notice, setNotice] = useState<string | null>(cameFromEmail ? 'Your email is confirmed. Sign in to start chatting.' : null);

  useEffect(() => {
    if (mode !== 'signup') return;
    const u = username.trim().toLowerCase();
    if (!u) return setNameState('idle');
    if (!/^[a-z0-9_]{3,20}$/.test(u)) return setNameState('invalid');
    setNameState('checking');
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('username_available', { name: u });
      setNameState(error ? 'idle' : data ? 'free' : 'taken');
    }, 350);
    return () => clearTimeout(t);
  }, [username, mode]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw new Error(error.message === 'Email not confirmed' ? 'Please confirm your email first. Check your inbox for the link.' : error.message);
      } else if (mode === 'signup') {
        const problem = passwordProblem(password);
        if (problem) throw new Error(problem);
        if (nameState === 'taken') throw new Error('That username is taken.');
        if (nameState === 'invalid') throw new Error('Usernames are 3 to 20 lowercase letters, numbers or underscores.');
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: redirectUrl(),
            data: { username: username.trim().toLowerCase(), display_name: displayName.trim() || username.trim() },
          },
        });
        if (error) throw error;
        if (data.session) return; // email confirmation is switched off on the server
        setMode('sent');
      } else if (mode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirectUrl() });
        if (error) throw error;
        setNotice('If that email has an account, a reset link is on its way. Open it in this same browser.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'sent') {
    return (
      <div className="auth">
        <div className="auth-card">
          <Mark size={72} />
          <h1>Check your email</h1>
          <p className="muted">
            We sent a confirmation link to <strong>{email}</strong>. Open it to activate your account, then come back and sign in.
          </p>
          <button className="btn" onClick={() => setMode('signin')}>
            Back to sign in
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit} noValidate>
        <div className="auth-brand">
          <Mark size={64} />
          <Wordmark size={44} />
        </div>
        <p className="muted center">Private messages, your colours.</p>

        {mode !== 'reset' && (
          <div className="tabs" role="tablist" aria-label="Account">
            <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'on' : ''} onClick={() => setMode('signin')}>
              Sign in
            </button>
            <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'on' : ''} onClick={() => setMode('signup')}>
              Create account
            </button>
          </div>
        )}
        {mode === 'reset' && <h1>Reset your password</h1>}

        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>

        {mode === 'signup' && (
          <>
            <label className="field">
              <span>Username</span>
              <input
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase())}
                aria-describedby="uname-hint"
              />
              <small id="uname-hint" className={nameState === 'taken' || nameState === 'invalid' ? 'error-text' : nameState === 'free' ? 'ok-text' : 'muted'}>
                {nameState === 'free' && 'Available'}
                {nameState === 'taken' && 'Already taken'}
                {nameState === 'invalid' && '3 to 20 lowercase letters, numbers or _'}
                {nameState === 'checking' && 'Checking'}
                {nameState === 'idle' && 'How friends find you. No phone number needed.'}
              </small>
            </label>
            <label className="field">
              <span>Display name</span>
              <input autoComplete="name" maxLength={40} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </label>
          </>
        )}

        {mode !== 'reset' && (
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              required
              minLength={mode === 'signup' ? 10 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {mode === 'signup' && <small className="muted">At least 10 characters, with a number or symbol.</small>}
          </label>
        )}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="ok-text" role="status">
            {notice}
          </p>
        )}

        <button className="btn primary wide" disabled={busy}>
          {busy ? 'Please wait' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
        </button>

        {mode === 'signin' && (
          <button type="button" className="link" onClick={() => setMode('reset')}>
            Forgotten your password?
          </button>
        )}
        {mode === 'reset' && (
          <button type="button" className="link" onClick={() => setMode('signin')}>
            Back to sign in
          </button>
        )}
        <p className="tiny muted center">
          Your messages are end-to-end encrypted. Glyde's server only ever stores scrambled data it cannot read.
        </p>
      </form>
    </div>
  );
}

export function NewPasswordScreen() {
  const { setRecovering } = useSession();
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(pw);
    if (problem) return setError(problem);
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setError(error.message);
    setRecovering(false);
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <Mark size={64} />
        <h1>Choose a new password</h1>
        <label className="field">
          <span>New password</span>
          <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary wide" disabled={busy}>
          Save password
        </button>
      </form>
    </div>
  );
}
