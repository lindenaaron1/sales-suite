// Runs inside a test container, for somebody who has no text of the team: one line of JSON as the answer.
//   attack.mjs scan <host>                          every port from 1 to 65535: which are open
//   attack.mjs listen                               what listens on this computer, by the system's own tables
//   attack.mjs flood <host> <port> <ip,ip,…> <each> connections that greet and then say nothing, <each> from every address;
//                                                   how many are open and how many were closed is written to /data/flood.json
import { readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { connect as greet } from 'node:tls';

const [kind, ...words] = process.argv.slice(2);
const say = (answer) => { console.log(JSON.stringify(answer)); };

if (kind === 'scan') {
  const [host] = words;
  const open = [];
  let next = 1;
  const tryOne = (port) => new Promise((done) => {
    const socket = connect({ host, port });
    const end = (yes) => { if (yes) open.push(port); socket.destroy(); done(); };
    socket.once('connect', () => end(true)).once('error', () => end(false)).setTimeout(1500, () => end(false));
  });
  // Four hundred at a time.
  await Promise.all(Array.from({ length: 400 }, async () => { for (let port = next++; port <= 65_535; port = next++) await tryOne(port); }));
  say({ open: open.sort((a, b) => a - b) });
  process.exit(0);
} else if (kind === 'listen') {
  // Linux writes addresses as hex figures, the lowest byte first.
  const plain = (hex) => (hex.length === 8 ? hex.match(/../g).reverse().map((pair) => Number.parseInt(pair, 16)).join('.') : hex === '00000000000000000000000001000000' ? '::1' : `v6:${hex}`);
  const all = [];
  for (const table of ['tcp', 'tcp6', 'udp', 'udp6']) {
    let lines = [];
    try { lines = readFileSync(`/proc/net/${table}`, 'utf8').split('\n').slice(1); } catch { /* this system has no such table */ }
    for (const line of lines) {
      const columns = line.trim().split(/\s+/);
      // For TCP only what waits for connections (state 0A). For UDP only what takes packets from anybody: a socket that
      // is tied to one other side, as for a question about a name, hears nobody else.
      if (columns.length < 4 || (table.startsWith('tcp') ? columns[3] !== '0A' : /[1-9a-f]/i.test(columns[2].slice(0, columns[2].lastIndexOf(':'))))) continue;
      const at = columns[1].lastIndexOf(':');
      all.push(`${table.slice(0, 3)} ${plain(columns[1].slice(0, at))}:${Number.parseInt(columns[1].slice(at + 1), 16)}`);
    }
  }
  say({ listen: [...new Set(all)].sort() });
} else if (kind === 'flood') {
  const [host, port, addresses, each] = words;
  let open = 0, closed = 0;
  for (const localAddress of addresses.split(',')) {
    for (let i = 0; i < Number(each); i++) {
      // Whose certificate it is does not matter to a stranger.
      const socket = greet({ host, port: Number(port), localAddress, rejectUnauthorized: false });
      socket.on('error', () => undefined);
      socket.once('secureConnect', () => { open += 1; });
      socket.once('close', () => { closed += 1; });
    }
  }
  setInterval(() => { try { writeFileSync('/data/flood.json', JSON.stringify({ open, closed })); } catch { /* at the next turn */ } }, 1000);
} else {
  console.error('Usage: attack.mjs scan|listen|flood …');
  process.exit(2);
}
