# glyde

Private, end-to-end encrypted messaging that looks the way you want.

Glyde is a prototype secure messenger. It runs in any modern browser (installable on phones as an app), and as desktop apps for macOS and Windows. Every message, photo and sticker is encrypted on your device before it leaves; the server only ever stores scrambled data it cannot read.

## What works today

- **Email sign-up with confirmation**, sign-in, password reset. Usernames instead of phone numbers.
- **End-to-end encryption** of every message, photo and sticker, per device, with safety numbers to verify contacts and a warning when someone's devices change.
- **Real-time chat**: direct messages and groups, live delivery, typing indicators, unread counts, delete for everyone.
- **Multi-device**: each phone, browser or desktop app gets its own keys. New messages reach all of them.
- **Personalisation**: dark, black and light modes, 8 colour presets plus a custom colour picker, 4 bubble shapes, 6 wallpapers, 4 fonts (including an easy-read font), text size, spacing, reduced motion. Themes sync across your devices, and every chat can have its own look.
- **Stickers and GIFs**: a built-in Glyde sticker pack, import your own stickers from other apps (WebP, PNG, GIF), paste or drag in images, and GIF search through KLIPY when an API key is set.
- **Installable**: works offline as a PWA shell; desktop builds for macOS (Apple silicon and Intel) and Windows.

## How it fits together

```mermaid
flowchart LR
  subgraph Device["Your device (browser, phone or desktop app)"]
    UI[React app and theme engine]
    E2EE[Web Crypto: ECDH P-256, HKDF, AES-256-GCM]
    Keys[(IndexedDB: non-extractable private key)]
  end
  subgraph Supabase["Supabase (sees ciphertext only)"]
    Auth[Auth: email sign-up]
    DB[(Postgres with Row Level Security)]
    RT[Realtime]
    ST[(Storage: encrypted files)]
  end
  UI --> E2EE --> DB
  E2EE --> ST
  Keys --- E2EE
  DB --> RT --> UI
  UI --> Auth
```

- **Front end:** React 19, TypeScript, Vite. One codebase for web and desktop.
- **Desktop:** Tauri 2 wraps the same build in a native window (small, fast, no bundled Chromium).
- **Back end:** Supabase: Auth, Postgres with Row Level Security, Realtime, Storage.
- **Hosting:** GitHub Pages for the web app; GitHub Actions builds the desktop apps and attaches them to Releases.

## Security model

Read [SECURITY.md](SECURITY.md) for the full threat model. In short:

- Each device creates an ECDH P-256 key pair inside Web Crypto. The private key is non-extractable and stays in the device's IndexedDB.
- Each message gets a fresh 256-bit key (AES-256-GCM, bound to the conversation and sending device). That key is then wrapped for every recipient device using ECDH plus HKDF.
- The database rules mean only members can read a conversation, only members can post, people can only send as themselves from their own registered device, and nobody can add members except through checked functions. These rules have their own automated tests (`supabase/tests/security.sql`).
- Not yet: forward secrecy and post-compromise security. The planned upgrade is MLS (RFC 9420) via OpenMLS.

## Setting it up

1. **Supabase:** create a project, open SQL Editor, paste all of [`supabase/schema.sql`](supabase/schema.sql) and run it.
2. **Supabase Auth:** under Authentication, URL Configuration, set the Site URL to your GitHub Pages address (for example `https://your-name.github.io/glyde/`) and add it to Redirect URLs.
3. **Config:** put your project URL and anon key in `.env.production` (see `.env.example`). The anon key is public by design; the database rules protect the data.
4. **GitHub Pages:** in the repo, Settings, Pages, set Source to GitHub Actions. Every push to `main` then deploys.
5. **Desktop apps:** push a tag such as `v0.1.0`; the macOS and Windows installers appear under Releases.

Supabase's built-in email service is rate-limited to a few emails an hour. For more than a handful of testers, add your own SMTP provider under Authentication, Emails.

## Development

```bash
npm install
cp .env.example .env.local   # fill in your Supabase details
npm run dev                  # web app on http://localhost:5173
npm test                     # encryption unit tests
npm run desktop:dev          # desktop app (needs Rust)
```

## Testing

- `npm test`: encryption tests (round trips, tampering, replay into another chat, forged sender, wrong device, safety numbers, non-extractable keys).
- `supabase/tests/security.sql`: 27 checks of the database rules against plain Postgres. CI runs these on every push.
- `tests/e2e/`: a full browser test. Two people sign up with real email confirmation, find each other, chat live, send stickers and encrypted photos, compare safety numbers, and add a second device. It also checks that the database holds only ciphertext. It runs against a local stack (Postgres, PostgREST, Supabase Auth and a small gateway standing in for Supabase Storage and Realtime).

## Roadmap

1. MLS (RFC 9420) for forward secrecy and efficient groups.
2. Native Android and iOS apps (Capacitor or Tauri mobile) with push notifications.
3. Encrypted backups and history transfer to new devices.
4. Disappearing messages, voice notes, reactions and replies.
5. A GIF proxy on the server so the GIF provider never sees users' IP addresses.
6. Code signing for the desktop apps, then an independent security audit.
