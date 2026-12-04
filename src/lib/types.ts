import type { Envelope } from './crypto';
import type { ChatTheme, Theme } from './theme';

export interface Profile {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  theme: Partial<Theme>;
}

export interface MemberSummary {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_device_id: string;
  envelope: Envelope;
  created_at: string;
}

export interface ConversationSummary {
  conversation_id: string;
  is_group: boolean;
  title: string | null;
  last_message_at: string;
  settings: { theme?: ChatTheme; muted?: boolean };
  unread: number;
  members: MemberSummary[];
  last_message: Omit<MessageRow, 'conversation_id'> | null;
}

export interface DeviceRow {
  id: string;
  user_id: string;
  public_key: string;
  label: string;
  created_at: string;
  last_seen_at: string;
}

/** What actually travels inside the encrypted envelope. The server never sees any of it. */
export type Payload =
  | { t: 'text'; body: string }
  | { t: 'sticker'; id: string }
  | { t: 'gif'; url: string; w: number; h: number; title?: string }
  | { t: 'image'; path: string; key: string; iv: string; mime: string; w: number; h: number; sticker?: boolean };

export type Decoded =
  | { ok: true; payload: Payload }
  | { ok: false; reason: 'not-for-device' | 'unreadable' };
