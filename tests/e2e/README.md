# End-to-end browser test

`e2e.mjs` drives two real Chrome sessions (a desktop and a phone-sized screen) through Glyde. It covers:

- sign-up with email confirmation
- finding each other by username
- live chat with typing indicators
- stickers and encrypted photos
- safety numbers
- per-chat and global themes
- sign-out and sign-in
- adding a second device

It finishes by checking the database directly to confirm it holds only ciphertext.

It runs against a local stack, set up by `start.sh` in `/tmp/sb`:

- Postgres 16 with `supabase/schema.sql`
- PostgREST
- Supabase Auth (GoTrue) with a local mail catcher (`mail.mjs`)
- `gateway.mjs`, which routes the API and stands in for Supabase Storage and Realtime

The gateway enforces the same Row Level Security rules, because it runs each storage and realtime check as the signed-in user. Copy these files to `/tmp/sb`, download the PostgREST and Supabase Auth binaries there, then run `start.sh` with the path to this repo.
