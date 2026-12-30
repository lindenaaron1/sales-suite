// The door of a main computer with nothing of the program behind it. It has a certificate of its own, so with the id
// and the name of a real team it is a false main computer; and it answers every request with what reached it, which
// shows what a joined computer sends.
//   door-only.mjs <team id> <name> <port> [file]
// On a person's computer it opens on 127.0.0.1 only. In a container it opens on the private addresses of the container.
// What reaches it is written into the file, one line for each request. Words on standard input: close, open, end.
import { appendFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { officeAddresses } from '../../apps/sales/src/server/office/addresses.js';
import { makeCertificate } from '../../apps/sales/src/server/office/certificate.js';
import { OfficeDoor } from '../../apps/sales/src/server/office/door.js';
import { toText } from '../../apps/sales/src/server/office/text.js';

const [id = '', name = '', wanted = '4621', file] = process.argv.slice(2);
if (!/^[\w-]{8,}$/.test(id) || !name) throw new Error('Usage: door-only.mjs <team id> <name> <port> [file]');
const inContainer = process.platform === 'linux' && existsSync('/.dockerenv');
const own = inContainer ? officeAddresses() : [{ name: 'inner', address: '127.0.0.1', bits: 8 }];
const at = own.map((one) => one.address);
const { pem, cert } = await makeCertificate();
const seen: string[] = [];
const reached = (line: string): void => { if (file) appendFileSync(file, `${line}\n`); };
const door = new OfficeDoor({
  pem, teamId: id, ...(!inContainer && { lets: () => true }),
  hello: () => ({ ok: true, app: 'sales-suite', version: '9.9.9', name, at, port: door.port }),
  seen: (_address, computer) => { reached(`came: ${computer}`); if (!seen.includes(computer)) seen.push(computer); },
  handle: (req, res) => {
    reached(`${req.method} ${req.url}`);
    let body = '';
    req.on('data', (part: Buffer) => { body += String(part); });
    req.on('end', () => {
      if (req.url === '/api/cut') { res.writeHead(200, { 'content-type': 'application/json', 'content-length': '5000' }); res.write('{"half":'); setTimeout(() => res.destroy(), 100); return; }
      const text = JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body, seen });
      res.writeHead(req.url === '/' ? 200 : 201, { 'content-type': 'application/json', 'set-cookie': 'session=abc; HttpOnly; SameSite=Strict; Path=/' });
      res.end(text);
    });
  },
});
const say = (line: unknown): void => { console.log(JSON.stringify(line)); };
const port = await door.open(own, Number(wanted));
say({ text: toText({ v: 1, id, cert, at, name, port: port ?? Number(wanted), program: '9.9.9', once: 'one-time-token-1234' }), port, at });
for await (const word of createInterface({ input: process.stdin })) {
  if (word === 'close') { await door.close(); say({ closed: true }); }
  if (word === 'open') say({ port: await door.open(own, Number(wanted)) });
  if (word === 'end') { await door.close(); process.exit(0); }
}
// In a container nothing is typed: the door stays open until the container goes.
await new Promise(() => undefined);
