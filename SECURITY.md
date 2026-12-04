# Glyde security notes

Glyde is a prototype. It has strong foundations, but it has not been independently audited, so please don't rely on it for anything life-critical yet.

## What is protected

| Asset | Protection |
| --- | --- |
| Message text, stickers, GIF links, photo keys | Encrypted on the sender's device (AES-256-GCM, fresh key per message). The server stores ciphertext only. |
| Photos and imported stickers | Encrypted on the device with a fresh AES-256-GCM key before upload. The key travels inside the encrypted message. |
| Private keys | Created by Web Crypto as non-extractable keys and kept in the device's IndexedDB. They are never uploaded. |
| Who can read a chat | Postgres Row Level Security: only members can read messages, see other members or download attachments. |
| Who can post | Only members, only as themselves, only from a device registered to their account. |
| Group membership | Only through server functions (`start_dm`, `create_group`); clients cannot add people directly. |
| Contact verification | 60-digit safety numbers, plus a warning when a verified contact's devices change. |
| Web page | Strict Content Security Policy: scripts only from the app itself; network access only to its own backend (and KLIPY if GIFs are on); no third-party fonts or trackers. |

## What the server can still see

The server can't read messages, but it does see some metadata: who is in which conversation, when messages are sent, their approximate size, and device labels such as "Chrome on macOS". Typing indicators travel through Supabase Realtime broadcast and are not encrypted, although they contain only a user id. Reducing metadata (sealed sender, private realtime channels) is on the roadmap.

## Known limitations

- **No forward secrecy yet.** Each device has one long-term key. If a device's key were stolen, past messages sent to that device could be decrypted. The fix is to move to MLS (RFC 9420).
- **Key directory trust.** Public keys come from the server. A malicious server could add a fake device; safety numbers and the "devices changed" warning are the defence, so verify contacts you rely on.
- **New devices don't get history.** This is deliberate: there's no server-side copy of readable messages.
- **Browser storage.** Clearing site data deletes that device's keys, and its old messages can no longer be read there.
- **GIF search** goes directly from the device to KLIPY, which sees the search terms and the device's IP address. A server-side proxy is planned.
- **Desktop builds are unsigned**, so macOS and Windows will warn on first launch.
- **Email.** Supabase's default email sender is rate-limited; use your own SMTP provider for real testing.

## Reporting a problem

Open a private security advisory on this repository rather than a public issue.
