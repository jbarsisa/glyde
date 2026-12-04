-- Security tests for the Glyde schema. Run after stubs.sql and schema.sql.
-- Each block raises an exception if a rule is broken, so psql -v ON_ERROR_STOP=1 fails the run.
\set QUIET on
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'ada@example.com', '{"username":"ada","display_name":"Ada"}'),
  ('00000000-0000-0000-0000-00000000000b', 'ben@example.com', '{"username":"ben","display_name":"Ben"}'),
  ('00000000-0000-0000-0000-00000000000e', 'eve@example.com', '{"username":"eve","display_name":"Eve"}'),
  ('00000000-0000-0000-0000-00000000000f', 'dup@example.com', '{"username":"ada","display_name":"Copycat"}');

create or replace function pg_temp.act_as(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u, false);
  execute 'set role authenticated';
end $$;
create or replace function pg_temp.expect_fail(sql text, what text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    raise notice 'ok   blocked: %', what;
    return;
  end;
  raise exception 'FAIL not blocked: %', what;
end $$;
create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAIL %', what; end if;
  raise notice 'ok   %', what;
end $$;

-- profiles are created on sign-up, and a taken username is never duplicated
select pg_temp.check((select count(*) = 4 from public.profiles), 'a profile is created for every sign-up');
select pg_temp.check((select username <> 'ada' from public.profiles where id = '00000000-0000-0000-0000-00000000000f'), 'a duplicate username gets a unique fallback');

-- Ada registers a device and starts a chat with Ben
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
insert into public.devices (id, user_id, public_key) values ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', repeat('A', 88));
select pg_temp.expect_fail($$insert into public.devices (user_id, public_key) values ('00000000-0000-0000-0000-00000000000b', repeat('B', 88))$$, 'registering a device for someone else');
select pg_temp.expect_fail($$update public.profiles set username = 'admin' where id = auth.uid()$$, 'changing your username column directly');
select pg_temp.expect_fail($$insert into public.conversations (is_group) values (false)$$, 'creating conversations without the RPC');
create temp table t_conv as select public.start_dm('00000000-0000-0000-0000-00000000000b') as id;
grant select on t_conv to authenticated;
select pg_temp.check((select public.start_dm('00000000-0000-0000-0000-00000000000b') = id from t_conv), 'starting the same chat twice returns the same conversation');
select pg_temp.expect_fail($$select public.start_dm('00000000-0000-0000-0000-00000000000a')$$, 'starting a chat with yourself');
insert into public.messages (conversation_id, sender_id, sender_device_id, envelope)
  select id, '00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '{"v":1,"ct":"x","iv":"y","keys":{}}' from t_conv;
select pg_temp.expect_fail($$insert into public.messages (conversation_id, sender_id, sender_device_id, envelope)
  select id, '00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000a', '{}' from t_conv$$, 'sending as someone else');
select pg_temp.expect_fail($$insert into public.conversation_members (conversation_id, user_id)
  select id, '00000000-0000-0000-0000-00000000000e' from t_conv$$, 'adding someone to a conversation directly');
select pg_temp.check((select count(*) = 1 from public.messages), 'Ada sees her own message');
insert into storage.objects (bucket_id, name) select 'attachments', id || '/photo.bin' from t_conv;
select pg_temp.expect_fail($$insert into storage.objects (bucket_id, name) values ('attachments', 'not-a-conversation/x.bin')$$, 'uploading outside a conversation folder');
reset role;

-- Eve is not in the chat and must see nothing
select pg_temp.act_as('00000000-0000-0000-0000-00000000000e');
insert into public.devices (id, user_id, public_key) values ('10000000-0000-0000-0000-00000000000e', '00000000-0000-0000-0000-00000000000e', repeat('E', 88));
select pg_temp.check((select count(*) = 0 from public.messages), 'an outsider cannot read the messages');
select pg_temp.check((select count(*) = 0 from public.conversations), 'an outsider cannot see the conversation');
select pg_temp.check((select count(*) = 0 from public.conversation_members), 'an outsider cannot see who is talking to whom');
select pg_temp.check((select count(*) = 0 from public.my_conversations()), 'an outsider''s chat list is empty');
select pg_temp.check((select count(*) = 0 from storage.objects), 'an outsider cannot see attachments');
select pg_temp.expect_fail($$insert into public.messages (conversation_id, sender_id, sender_device_id, envelope)
  select id, auth.uid(), '10000000-0000-0000-0000-00000000000e', '{}' from t_conv$$, 'posting into a conversation you are not in');
select pg_temp.expect_fail($$insert into storage.objects (bucket_id, name) select 'attachments', id || '/evil.bin' from t_conv$$, 'uploading into someone else''s conversation');
with d as (delete from public.messages returning 1) select pg_temp.check((select count(*) = 0 from d), 'an outsider cannot delete messages');
reset role;

-- Ben sees the chat, the unread count, and can mark it read
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select unread = 1 and jsonb_array_length(members) = 2 and last_message is not null from public.my_conversations()), 'Ben''s chat list shows 1 unread message from Ada');
select public.mark_read((select id from t_conv));
select pg_temp.check((select unread = 0 from public.my_conversations()), 'marking read clears the unread count');
select pg_temp.check((select count(*) = 1 from storage.objects), 'a member can download the attachment');
select pg_temp.expect_fail($$update public.conversation_members set last_read_at = now() - interval '1 day' where user_id = auth.uid()$$, 'editing read markers outside the RPC');
update public.conversation_members set settings = '{"accent":"#FF7A59"}' where user_id = auth.uid();
with d as (delete from public.messages returning 1) select pg_temp.check((select count(*) = 0 from d), 'Ben cannot delete Ada''s messages');
reset role;

-- Signed-out visitors get nothing except the username check
set role anon;
select pg_temp.expect_fail($$select * from public.profiles$$, 'reading profiles while signed out');
select pg_temp.expect_fail($$select * from public.messages$$, 'reading messages while signed out');
select pg_temp.check(public.username_available('newname') and not public.username_available('ada'), 'username check works while signed out');
reset role;

\echo 'All security checks passed'
