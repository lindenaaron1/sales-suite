// Takes the command for an AI out of AWS-GUIDE.md, word for word, puts in a key file and an address, and tries it:
//   node scripts/try-ai-over-ssh.mjs <key file> <address> [port] [known hosts file]
// SSH is told only one thing the guide leaves out: that nobody is there to answer a question, because an AI program has nobody either.
// With a known hosts file of its own it reads and changes nothing of this computer's own SSH settings.
import { readFileSync } from 'node:fs';
import { TOOLS, tryAiCommand } from './try-ai-command.mjs';

/** The parts of the guide's command. */
export function guideCommand(guide, key, address, port, known) {
  const line = /`(ssh -i [^`]+)`/.exec(guide)?.[1];
  if (!line) throw new Error('AWS-GUIDE.md has no line that begins with "ssh -i".');
  const parts = (line.match(/"[^"]*"|<[^>]*>|[^\s"<>]+(?:<[^>]*>)?/g) ?? []).map((part) => part.replaceAll('"', '').replace('<key file>', () => key).replace('<address>', () => address));
  if (parts.some((part) => /[<>]/.test(part)) || !parts.includes(key) || !parts.includes(`ubuntu@${address}`)) throw new Error(`The line in AWS-GUIDE.md is not understood: ${line}`);
  return [parts[0], ...(port ? ['-p', port] : []), '-o', 'BatchMode=yes', ...(known ? ['-F', 'none', '-o', `UserKnownHostsFile="${known}"`] : []), ...parts.slice(1)];
}

if (process.argv[1]?.endsWith('try-ai-over-ssh.mjs')) {
  const [key, address, port, known] = process.argv.slice(2);
  try {
    if (!key || !address) throw new Error('Give the key file and the address: node scripts/try-ai-over-ssh.mjs <key file> <address> [port] [known hosts file]');
    const parts = guideCommand(readFileSync(new URL('../AWS-GUIDE.md', import.meta.url), 'utf8'), key, address, port, known);
    console.log(parts.join(' '));
    const { tools, apps } = await tryAiCommand(parts);
    if (tools.length !== TOOLS || !/\bSales\b/.test(apps)) throw new Error(`Expected ${TOOLS} tools and the app Sales, got ${tools.length} tools and: ${apps}`);
    console.log(`An AI reaches the program over SSH: ${tools.length} tools, and list_apps names Sales.`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
