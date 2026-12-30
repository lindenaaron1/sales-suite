// What the tests of the team part share: texts for joining, and a small file that plays the commands of the server.
/** A text for joining in the form of the real one: a start, plain letters and figures, a check sum, an end. */
export const textOf = (value: object) => `SalesSuiteTeam1/${Buffer.from(JSON.stringify(value)).toString('base64').replace(/=+$/, '')}/0123abcd/end`
export const TEXT = textOf({ v: 1, id: 'team-id-0123456789', name: 'FRONT-DESK', once: 'one-time_token.123' })
export const PLAIN_TEXT = textOf({ v: 1, id: 'team-id-0123456789', name: 'FRONT-DESK' })

/**
 * Plays the server's commands `join-text` and `reset-admin`. What it was called with goes into a file beside it, the text it was given never.
 * With a file "full" beside it, nothing can be written down.
 */
export const SERVER = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const words = process.argv.slice(2);
appendFileSync(path.join(import.meta.dirname, 'ran.txt'), JSON.stringify({ words, flags: process.execArgv, database: process.env.DATABASE_URL ?? null }) + '\\n');
const [word, ...rest] = words;
if (word === 'join-text') {
  const found = /^SalesSuiteTeam1\\/([A-Za-z0-9+\\/]+)\\/[0-9a-f]{8}\\/end$/.exec(readFileSync(0, 'utf8').trim());
  if (!found) console.log(JSON.stringify({ ok: false, message: "This isn't a text for joining a team. Ask the admin of your team for it." }));
  else {
    const { name, once } = JSON.parse(Buffer.from(found[1], 'base64').toString('utf8'));
    if (rest[1] === '--look') console.log(JSON.stringify({ ok: true, name, once: null }));
    else if (existsSync(path.join(import.meta.dirname, 'full'))) console.log(JSON.stringify({ ok: false, message: 'The disk is full.' }));
    else {
      writeFileSync(rest[0], JSON.stringify({ name }));
      console.log(JSON.stringify({ ok: true, name, once: once ?? null }));
    }
  }
} else if (word === 'reset-admin' && rest.length === 0) {
  console.error('Name the admin whose sign-in is to be reset: reset-admin <sign-in name>\\n  dana  (Dana Ashdown)\\n  alex  (Alex Birchwood)');
  process.exit(1);
} else if (word === 'reset-admin') {
  console.log('The sign-in of ' + rest[0] + ' is reset. They are signed out everywhere, and their old password, authenticator and recovery codes are worth nothing.\\nThis invitation lets them choose a new password and set up a new authenticator. It works once, until 2026-12-30 17:00 UTC:\\n\\n${TEXT}');
} else process.exit(2);
`
