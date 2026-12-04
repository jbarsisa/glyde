-- Glyde database schema for Supabase.
-- Paste this whole file into Supabase: SQL Editor -> New query -> Run.
-- Safe to run again: it only creates what is missing and replaces functions and policies.
--
-- Security model: the server only ever stores ciphertext. Row Level Security makes sure
-- people can read only their own conversations, and only members can post into them.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null check (char_length(display_name) between 1 and 40),
  avatar_color text not null default '#00E5FF' check (avatar_color ~ '^#[0-9A-Fa-f]{6}$'),
  theme jsonb not null default '{}'::jsonb check (pg_column_size(theme) < 8192),
  created_at timestamptz not null default now()
);

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  public_key text not null check (char_length(public_key) between 80 and 120),
  label text not null default 'Device' check (char_length(label) <= 60),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists devices_user_idx on public.devices (user_id);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  is_group boolean not null default false,
  title text check (title is null or char_length(title) <= 60),
  dm_key text unique, -- sorted pair of user ids, stops duplicate direct chats
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  settings jsonb not null default '{}'::jsonb check (pg_column_size(settings) < 8192),
  primary key (conversation_id, user_id)
);
create index if not exists members_user_idx on public.conversation_members (user_id);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  sender_device_id uuid not null references public.devices (id) on delete cascade,
  envelope jsonb not null check (pg_column_size(envelope) < 65536),
  created_at timestamptz not null default now()
);
create index if not exists messages_conv_time_idx on public.messages (conversation_id, created_at desc);

-- ---------------------------------------------------------------- helpers
create or replace function public.is_member(conv uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.conversation_members where conversation_id = conv and user_id = auth.uid());
$$;

create or replace function public.shares_conversation(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversation_members a
    join public.conversation_members b on a.conversation_id = b.conversation_id
    where a.user_id = auth.uid() and b.user_id = other
  );
$$;

-- New sign-ups get a profile from the details they entered.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  uname text := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  dname text := coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), uname);
begin
  if uname !~ '^[a-z0-9_]{3,20}$' then
    uname := 'user_' || substr(replace(new.id::text, '-', ''), 1, 12);
  end if;
  if exists (select 1 from public.profiles where username = uname) then
    uname := left(uname, 13) || '_' || substr(replace(new.id::text, '-', ''), 1, 6);
  end if;
  insert into public.profiles (id, username, display_name)
  values (new.id, uname, left(coalesce(nullif(dname, ''), uname), 40));
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.username_available(name text)
returns boolean language sql stable security definer set search_path = public as $$
  select name ~ '^[a-z0-9_]{3,20}$' and not exists (select 1 from public.profiles where username = name);
$$;

-- Find or create a direct chat with another person.
create or replace function public.start_dm(other uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  key text;
  conv uuid;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if other is null or other = me then raise exception 'Pick someone else to chat with'; end if;
  if not exists (select 1 from public.profiles where id = other) then raise exception 'No such user'; end if;
  key := least(me::text, other::text) || ':' || greatest(me::text, other::text);
  select id into conv from public.conversations where dm_key = key;
  if conv is null then
    insert into public.conversations (is_group, dm_key, created_by) values (false, key, me)
      on conflict (dm_key) do nothing returning id into conv;
    if conv is null then select id into conv from public.conversations where dm_key = key; end if;
    insert into public.conversation_members (conversation_id, user_id) values (conv, me), (conv, other)
      on conflict do nothing;
  end if;
  return conv;
end;
$$;

-- Create a group chat with up to 50 people.
create or replace function public.create_group(group_title text, member_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  conv uuid;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if coalesce(array_length(member_ids, 1), 0) < 1 or array_length(member_ids, 1) > 49 then
    raise exception 'A group needs between 2 and 50 people';
  end if;
  insert into public.conversations (is_group, title, created_by)
    values (true, left(coalesce(nullif(trim(group_title), ''), 'New group'), 60), me) returning id into conv;
  insert into public.conversation_members (conversation_id, user_id)
    select conv, u from (select me as u union select unnest(member_ids)) s
    where exists (select 1 from public.profiles p where p.id = s.u)
    on conflict do nothing;
  return conv;
end;
$$;

-- Everything the chat list needs in one call.
create or replace function public.my_conversations()
returns table (
  conversation_id uuid,
  is_group boolean,
  title text,
  last_message_at timestamptz,
  settings jsonb,
  unread bigint,
  members jsonb,
  last_message jsonb
) language sql stable security definer set search_path = public as $$
  select c.id, c.is_group, c.title, c.last_message_at, me.settings,
    (select count(*) from public.messages m
      where m.conversation_id = c.id and m.created_at > me.last_read_at and m.sender_id <> auth.uid()) as unread,
    (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_color', p.avatar_color)), '[]'::jsonb)
      from public.conversation_members cm join public.profiles p on p.id = cm.user_id
      where cm.conversation_id = c.id) as members,
    (select to_jsonb(lm) from (
        select m.id, m.sender_id, m.sender_device_id, m.envelope, m.created_at
        from public.messages m where m.conversation_id = c.id order by m.created_at desc limit 1) lm) as last_message
  from public.conversations c
  join public.conversation_members me on me.conversation_id = c.id and me.user_id = auth.uid()
  order by c.last_message_at desc;
$$;

create or replace function public.mark_read(conv uuid)
returns void language sql security definer set search_path = public as $$
  update public.conversation_members set last_read_at = now()
  where conversation_id = conv and user_id = auth.uid();
$$;

-- Keep the chat list ordered by latest activity.
create or replace function public.touch_conversation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  return new;
end;
$$;
drop trigger if exists on_message_insert on public.messages;
create trigger on_message_insert after insert on public.messages
  for each row execute function public.touch_conversation();

-- ---------------------------------------------------------------- row level security
alter table public.profiles enable row level security;
alter table public.devices enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

drop policy if exists "profiles readable by signed-in users" on public.profiles;
create policy "profiles readable by signed-in users" on public.profiles
  for select to authenticated using (true);
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "device keys readable by signed-in users" on public.devices;
create policy "device keys readable by signed-in users" on public.devices
  for select to authenticated using (true);
drop policy if exists "register own device" on public.devices;
create policy "register own device" on public.devices
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "update own device" on public.devices;
create policy "update own device" on public.devices
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "remove own device" on public.devices;
create policy "remove own device" on public.devices
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists "members see their conversations" on public.conversations;
create policy "members see their conversations" on public.conversations
  for select to authenticated using (public.is_member(id));

drop policy if exists "members see fellow members" on public.conversation_members;
create policy "members see fellow members" on public.conversation_members
  for select to authenticated using (public.is_member(conversation_id));
drop policy if exists "update own membership settings" on public.conversation_members;
create policy "update own membership settings" on public.conversation_members
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "leave a conversation" on public.conversation_members;
create policy "leave a conversation" on public.conversation_members
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages
  for select to authenticated using (public.is_member(conversation_id));
drop policy if exists "members send as themselves from their own device" on public.messages;
create policy "members send as themselves from their own device" on public.messages
  for insert to authenticated with check (
    sender_id = auth.uid()
    and public.is_member(conversation_id)
    and exists (select 1 from public.devices d where d.id = sender_device_id and d.user_id = auth.uid())
  );
drop policy if exists "delete own messages" on public.messages;
create policy "delete own messages" on public.messages
  for delete to authenticated using (sender_id = auth.uid());

-- Column-level limits: people may only change these columns.
revoke update on public.profiles from authenticated;
grant update (display_name, avatar_color, theme) on public.profiles to authenticated;
revoke update on public.conversation_members from authenticated;
grant update (settings) on public.conversation_members to authenticated;
revoke update on public.devices from authenticated;
grant update (label, last_seen_at) on public.devices to authenticated;
revoke update on public.messages from authenticated;

-- Nothing is readable without signing in, apart from the username check.
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.start_dm(uuid), public.create_group(text, uuid[]), public.my_conversations(),
  public.mark_read(uuid), public.is_member(uuid), public.shares_conversation(uuid) to authenticated;

-- ---------------------------------------------------------------- realtime
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- ---------------------------------------------------------------- encrypted attachments
-- Files are encrypted on the device before upload; the path starts with the conversation id
-- so only members can upload or download.
create or replace function public.can_access_attachment(path text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  folder text := split_part(path, '/', 1);
begin
  if folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public.is_member(folder::uuid);
end;
$$;
grant execute on function public.can_access_attachment(text) to authenticated;
insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = 10485760;

drop policy if exists "members upload attachments" on storage.objects;
create policy "members upload attachments" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'attachments' and public.can_access_attachment(name)
  );
drop policy if exists "members download attachments" on storage.objects;
create policy "members download attachments" on storage.objects
  for select to authenticated using (
    bucket_id = 'attachments' and public.can_access_attachment(name)
  );
