import { useEffect, useState, useSyncExternalStore } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { LocalDevice } from './keystore';
import { decode, previewText } from './messaging';
import { supabase } from './supabase';
import type { ConversationSummary, MessageRow } from './types';

// One shared store for the chat list plus a single realtime stream of new messages.
type Listener = () => void;
type MessageListener = (m: MessageRow) => void;

let list: ConversationSummary[] = [];
let loaded = false;
const previews = new Map<string, string>();
const listeners = new Set<Listener>();
const messageListeners = new Set<MessageListener>();
let channel: RealtimeChannel | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let me: LocalDevice | null = null;

function emit() {
  list = [...list];
  listeners.forEach((l) => l());
}

export async function refreshConversations() {
  const { data, error } = await supabase.rpc('my_conversations');
  if (error) throw error;
  list = (data ?? []) as ConversationSummary[];
  loaded = true;
  if (me) {
    await Promise.all(
      list.map(async (c) => {
        if (c.last_message) previews.set(c.conversation_id, previewText(await decode({ ...c.last_message, conversation_id: c.conversation_id }, me!)));
        else previews.delete(c.conversation_id);
      }),
    );
  }
  emit();
}

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void refreshConversations(), 250);
}

export function startConversationSync(device: LocalDevice) {
  if (me?.deviceId === device.deviceId && channel) return;
  me = device;
  void refreshConversations();
  channel?.unsubscribe();
  channel = supabase
    .channel(`inbox:${device.userId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => {
      const m = p.new as MessageRow;
      messageListeners.forEach((l) => l(m));
      if (!list.some((c) => c.conversation_id === m.conversation_id)) return scheduleRefresh();
      scheduleRefresh();
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') scheduleRefresh(); // catch up after a reconnect
    });
}

export function stopConversationSync() {
  channel?.unsubscribe();
  channel = null;
  me = null;
  list = [];
  loaded = false;
  previews.clear();
  emit();
}

export function onNewMessage(l: MessageListener) {
  messageListeners.add(l);
  return () => void messageListeners.delete(l);
}

function subscribe(l: Listener) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function useConversations() {
  const snapshot = useSyncExternalStore(subscribe, () => list);
  return { conversations: snapshot, loaded, previews };
}

export function useConversation(id: string | undefined) {
  const { conversations } = useConversations();
  const conv = conversations.find((c) => c.conversation_id === id);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (id && loaded && !conv) {
      void refreshConversations().then(() => setMissing(!list.some((c) => c.conversation_id === id)));
    } else setMissing(false);
  }, [id, conv]);
  return { conv, missing };
}

export function conversationName(c: ConversationSummary, myId: string) {
  if (c.is_group) return c.title || 'Group';
  const other = c.members.find((m) => m.id !== myId);
  return other?.display_name ?? 'Just you';
}

export function updateLocalSettings(id: string, settings: ConversationSummary['settings']) {
  list = list.map((c) => (c.conversation_id === id ? { ...c, settings } : c));
  emit();
}

export function clearUnread(id: string) {
  list = list.map((c) => (c.conversation_id === id ? { ...c, unread: 0 } : c));
  emit();
}
