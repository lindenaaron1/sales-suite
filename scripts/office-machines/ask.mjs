// Runs inside a test container: one request, or one look at ports, and one line of JSON as the answer.
//   ask.mjs http <method> <url> [body as JSON] [headers as JSON]
//   ask.mjs ports <host> <first> <last>
//   ask.mjs tls <host> <port> <options as JSON: path, headers, maxVersion>
//   ask.mjs find <file> <text>...        which of the texts are in the file
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { request as secureRequest } from 'node:https';
import { connect } from 'node:net';

const [kind, ...words] = process.argv.slice(2);
const say = (answer) => { console.log(JSON.stringify(answer)); };

if (kind === 'http') {
  const [method, url, body = '', headers = '{}'] = words;
  const out = request(url, { method, headers: { ...(body && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }), ...JSON.parse(headers) } }, (back) => {
    let text = '';
    // The cookies come along, for whoever plays a browser.
    back.setEncoding('utf8').on('data', (part) => { text += part; }).on('end', () => say({ status: back.statusCode, text, cookies: back.headers['set-cookie'] ?? [] }));
    back.on('error', () => say({ status: back.statusCode, text, cut: true }));
  });
  out.setTimeout(20_000, () => out.destroy(new Error('no answer in time')));
  out.on('error', (error) => say({ error: error.code ?? error.message }));
  out.end(body || undefined);
} else if (kind === 'ports') {
  const [host, first, last] = words;
  const open = [];
  await Promise.all(Array.from({ length: Number(last) - Number(first) + 1 }, (_one, i) => Number(first) + i).map((port) => new Promise((done) => {
    const socket = connect({ host, port });
    const end = (yes) => { if (yes) open.push(port); socket.destroy(); done(); };
    socket.once('connect', () => end(true)).once('error', () => end(false)).setTimeout(1000, () => end(false));
  })));
  say({ open: open.sort((a, b) => a - b) });
} else if (kind === 'tls') {
  const [host, port, options = '{}'] = words;
  const { path = '/api/health', headers = {}, maxVersion } = JSON.parse(options);
  // A stranger does not care whose certificate it is.
  const out = secureRequest({ host, port: Number(port), path, headers: { host: '127.0.0.1:4620', ...headers }, setHost: false, rejectUnauthorized: false, agent: false, ...(maxVersion && { maxVersion }) }, (back) => {
    let text = '';
    back.setEncoding('utf8').on('data', (part) => { text += part; }).on('end', () => say({ status: back.statusCode, text }));
  });
  out.setTimeout(8000, () => out.destroy(new Error('no answer in time')));
  out.on('error', (error) => say({ error: error.code ?? error.message }));
  out.end();
} else if (kind === 'find') {
  const [file, ...texts] = words;
  const all = readFileSync(file);
  say({ bytes: all.length, found: texts.filter((text) => all.includes(text)) });
} else {
  console.error('Usage: ask.mjs http|ports|tls|find …');
  process.exit(2);
}
