// Catches emails Supabase Auth sends (confirmation, password reset) and saves them for the tests.
import fs from 'node:fs';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';

fs.mkdirSync('/tmp/sb/mail', { recursive: true });
const server = new SMTPServer({
  authOptional: true,
  allowInsecureAuth: true,
  authMethods: ['PLAIN', 'LOGIN'],
  onAuth(_auth, _session, cb) {
    cb(null, { user: 'test' });
  },
  disabledCommands: ['STARTTLS'],
  onData(stream, _session, cb) {
    simpleParser(stream).then((m) => {
      const to = m.to?.value?.[0]?.address ?? 'unknown';
      fs.writeFileSync(`/tmp/sb/mail/${Date.now()}-${to}.json`, JSON.stringify({ to, subject: m.subject, text: m.text, html: m.html }));
      cb();
    }, cb);
  },
});
server.listen(2500, '127.0.0.1', () => console.log('smtp on :2500'));
