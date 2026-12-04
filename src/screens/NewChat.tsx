import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar, Icon, Spinner } from '../components/ui';
import { refreshConversations } from '../lib/conversations';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import type { MemberSummary } from '../lib/types';

export function NewChat() {
  const { profile } = useSession();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<MemberSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState(false);
  const [picked, setPicked] = useState<MemberSummary[]>([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const term = q.trim().toLowerCase().replace(/^@/, '');
    if (term.length < 2) return setResults([]);
    setBusy(true);
    const t = setTimeout(async () => {
      // Only plain characters reach the filter, and values are quoted, so nothing can alter the query.
      const safe = term.replace(/[^\p{L}\p{N} _.-]/gu, '');
      if (!safe) return setBusy(false);
      const { data } = await supabase
        .from('profiles')
        .select('id, username, display_name, avatar_color')
        .or(`username.ilike."${safe}%",display_name.ilike."%${safe}%"`)
        .neq('id', profile!.id)
        .limit(20);
      setResults((data ?? []) as MemberSummary[]);
      setBusy(false);
    }, 300);
    return () => clearTimeout(t);
  }, [q, profile]);

  async function startDm(u: MemberSummary) {
    setError(null);
    const { data, error } = await supabase.rpc('start_dm', { other: u.id });
    if (error) return setError(error.message);
    await refreshConversations();
    navigate(`/c/${data}`);
  }

  async function createGroup() {
    setError(null);
    if (picked.length < 1) return setError('Add at least one person.');
    const { data, error } = await supabase.rpc('create_group', { group_title: title.trim() || 'New group', member_ids: picked.map((p) => p.id) });
    if (error) return setError(error.message);
    await refreshConversations();
    navigate(`/c/${data}`);
  }

  function toggle(u: MemberSummary) {
    setPicked((p) => (p.some((x) => x.id === u.id) ? p.filter((x) => x.id !== u.id) : [...p, u]));
  }

  return (
    <section className="page">
      <header className="page-head">
        <Link to="/" className="icon-btn back" aria-label="Back">
          <Icon name="back" size={26} />
        </Link>
        <h1>{group ? 'New group' : 'New chat'}</h1>
      </header>
      <div className="page-body narrow">
        <div className="tabs">
          <button className={!group ? 'on' : ''} onClick={() => setGroup(false)}>
            Person
          </button>
          <button className={group ? 'on' : ''} onClick={() => setGroup(true)}>
            Group
          </button>
        </div>
        {group && (
          <label className="field">
            <span>Group name</span>
            <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="Five-a-side, Family, Book club" />
          </label>
        )}
        <label className="field">
          <span>Find people by username or name</span>
          <input autoFocus autoCapitalize="none" spellCheck={false} value={q} onChange={(e) => setQ(e.target.value)} placeholder="@username" />
        </label>
        {group && picked.length > 0 && (
          <div className="chips">
            {picked.map((p) => (
              <button key={p.id} className="chip" onClick={() => toggle(p)} aria-label={`Remove ${p.display_name}`}>
                {p.display_name} <Icon name="close" size={14} />
              </button>
            ))}
          </div>
        )}
        {busy && (
          <div className="center pad">
            <Spinner />
          </div>
        )}
        <ul className="people">
          {results.map((u) => {
            const on = picked.some((p) => p.id === u.id);
            return (
              <li key={u.id}>
                <button className={`person${on ? ' on' : ''}`} onClick={() => (group ? toggle(u) : startDm(u))}>
                  <Avatar name={u.display_name} colour={u.avatar_color} size={40} />
                  <span>
                    <strong>{u.display_name}</strong>
                    <span className="muted">@{u.username}</span>
                  </span>
                  {group && on && <Icon name="check" />}
                </button>
              </li>
            );
          })}
        </ul>
        {q.trim().length >= 2 && !busy && results.length === 0 && <p className="muted">No one found. Ask your friend for their exact username.</p>}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {group && (
          <button className="btn primary wide" onClick={createGroup} disabled={picked.length < 1}>
            Create group with {picked.length + 1} people
          </button>
        )}
        <p className="tiny muted">Your username is @{profile!.username}. Share it so friends can find you.</p>
      </div>
    </section>
  );
}
