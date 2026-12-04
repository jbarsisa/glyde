import { useEffect, useMemo, useState } from 'react';
import { Link, useMatch, useNavigate } from 'react-router-dom';
import { Avatar, Icon, Mark, Spinner, timeLabel, Wordmark } from '../components/ui';
import { conversationName, startConversationSync, stopConversationSync, useConversations } from '../lib/conversations';
import { useSession } from '../lib/session';

export function ChatList() {
  const { device, profile } = useSession();
  const { conversations, loaded, previews } = useConversations();
  const [query, setQuery] = useState('');
  const active = useMatch('/c/:id')?.params.id;
  const navigate = useNavigate();

  useEffect(() => {
    if (device) startConversationSync(device);
    return () => stopConversationSync();
  }, [device]);

  const myId = profile!.id;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => conversationName(c, myId).toLowerCase().includes(q) || c.members.some((m) => m.username.includes(q)));
  }, [conversations, query, myId]);

  return (
    <div className="list-pane">
      <header className="list-head">
        <div className="brand">
          <Mark size={34} />
          <Wordmark size={26} />
        </div>
        <div className="head-actions">
          <Link className="icon-btn" to="/settings" aria-label="Settings">
            <Icon name="settings" />
          </Link>
          <Link className="icon-btn accent" to="/new" aria-label="New chat">
            <Icon name="plus" />
          </Link>
        </div>
      </header>
      <label className="search">
        <Icon name="search" size={18} />
        <span className="sr-only">Search chats</span>
        <input placeholder="Search chats" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>

      <nav className="chat-items" aria-label="Chats">
        {!loaded && (
          <div className="center pad">
            <Spinner />
          </div>
        )}
        {loaded && conversations.length === 0 && (
          <div className="list-empty">
            <p>No chats yet.</p>
            <button className="btn primary" onClick={() => navigate('/new')}>
              Start a chat
            </button>
          </div>
        )}
        {shown.map((c) => {
          const name = conversationName(c, myId);
          const other = c.members.find((m) => m.id !== myId);
          return (
            <Link key={c.conversation_id} to={`/c/${c.conversation_id}`} className={`chat-item${active === c.conversation_id ? ' active' : ''}`}>
              {c.is_group ? (
                <span className="avatar group" aria-hidden="true">
                  <Icon name="users" size={20} />
                </span>
              ) : (
                <Avatar name={name} colour={other?.avatar_color ?? '#C9D1E0'} />
              )}
              <span className="chat-item-text">
                <span className="row">
                  <strong className="ellipsis">{name}</strong>
                  {c.last_message && <time className="tiny muted">{timeLabel(c.last_message.created_at)}</time>}
                </span>
                <span className="row">
                  <span className="ellipsis muted preview">
                    {c.last_message ? (c.last_message.sender_id === myId ? 'You: ' : '') + (previews.get(c.conversation_id) ?? '') : 'Say hello'}
                  </span>
                  {c.unread > 0 && <span className="badge" aria-label={`${c.unread} unread`}>{c.unread > 99 ? '99+' : c.unread}</span>}
                </span>
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
