// Runs inside a test container: stands between a joined computer and the main computer, passes every byte on in both
// directions, and writes all of them into a file, as somebody would who listens on the network.
//   relay.mjs <host of the main computer> <port> <file>
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';

const [host, port, file] = process.argv.slice(2);
// It listens on every address, which is right in a test container and nowhere else.
if (process.platform !== 'linux' || !existsSync('/.dockerenv')) throw new Error('This relay runs inside a container only.');
writeFileSync(file, '');
createServer((near) => {
  const far = connect(Number(port), host);
  near.on('data', (part) => appendFileSync(file, part)).pipe(far);
  far.on('data', (part) => appendFileSync(file, part)).pipe(near);
  near.on('error', () => far.destroy());
  far.on('error', () => near.destroy());
}).listen(Number(port), '0.0.0.0');
