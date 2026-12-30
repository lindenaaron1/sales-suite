import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { win32 } from 'node:path';

/**
 * What tells this computer from every other one, as far as a program can read it without special rights. Only hashes are
 * kept: the ids themselves are nobody's business. `hardware` belongs to the machine: it stays when the system is put on
 * anew, and it is another one when a disk or a data folder is copied to another machine. `system` belongs to the installed
 * system: a copy of the whole disk takes it along, a copy of the data folder does not. `cards` are the network cards that
 * were in use, one hash for each: a third sign for a start at which the machine can't be asked for its id. A kind that is
 * missing could not be read.
 */
export interface MachineMark { readonly hardware?: string; readonly system?: string; readonly cards?: readonly string[] }

/** The network cards as the system lists them: only their hardware addresses are looked at. */
export type CardTable = Readonly<Record<string, readonly { readonly mac: string; readonly internal: boolean }[] | undefined>>;
const MOST_CARDS = 16;

const SYSTEM_ROOT = process.env['SystemRoot'] ?? 'C:\\Windows';
/** With their whole paths: Windows looks for a bare name in the current folder first, where another program could have it. */
const POWERSHELL = win32.join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const REG = win32.join(SYSTEM_ROOT, 'System32', 'reg.exe');

const ID = /[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i;
/** Ids that many machines share, because their maker never set one: they tell nothing. */
const NO_ID = new Set(['00000000000000000000000000000000', 'ffffffffffffffffffffffffffffffff', '03000200040005000006000700080009']);

/** The id in a text, as 32 small letters and figures. Null: there is none, or it is one that many machines share. */
export function idIn(text: string): string | null {
  const found = ID.exec(text)?.[0].replace(/-/g, '').toLowerCase() ?? null;
  return found === null || NO_ID.has(found) ? null : found;
}

/** What is kept of an id: enough to see whether it is the same one, and nothing to learn the id from. */
export const hashOfId = (kind: 'hardware' | 'system' | 'card', id: string): string => createHash('sha256').update(`sales-suite office ${kind} ${id}`).digest('hex');

/**
 * One hash for each network card that has a hardware address of its own. An address that a program made up is left out:
 * it changes from one network to the next, and many machines carry the same one.
 */
export function cardsOf(table: CardTable): string[] {
  const found = new Set<string>();
  for (const list of Object.values(table)) {
    for (const { mac, internal } of list ?? []) {
      const address = String(mac).toLowerCase();
      if (internal || !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(address) || address === '00:00:00:00:00:00') continue;
      // The second bit of the first part says "made up on this computer", the first "for a group". The last is a made-up card that is the same everywhere.
      if ((parseInt(address.slice(0, 2), 16) & 3) !== 0 || address.startsWith('00:50:56:c0:00:')) continue;
      found.add(hashOfId('card', address));
    }
  }
  return [...found].sort().slice(0, MOST_CARDS);
}

/** What the reading needs from the system. A test gives its own. */
export interface MachineTools {
  readonly platform: NodeJS.Platform;
  readonly cards: () => CardTable;
  readonly read: (file: string) => Promise<string>;
  readonly run: (file: string, words: readonly string[]) => Promise<string>;
}

const run = (file: string, words: readonly string[]): Promise<string> => new Promise((done, failed) => {
  execFile(file, [...words], { timeout: 20_000, windowsHide: true }, (error, stdout) => { if (error) failed(error); else done(String(stdout)); });
});

const TOOLS: MachineTools = { platform: process.platform, cards: () => networkInterfaces() as CardTable, read: (file) => readFile(file, 'utf8'), run };

/** The value of one name in what `reg query` printed. */
const valueOf = (printed: string, name: string): string => printed.split('\n').find((line) => line.trim().startsWith(name))?.trim().split(/\s+/).at(-1) ?? '';

/**
 * Reads the mark of this machine. Nothing is changed, and no special rights are needed. Whatever can't be read is left out:
 * an empty mark says "can't tell", never "another computer".
 */
export async function machineMark(tools: Partial<MachineTools> = {}): Promise<MachineMark> {
  const { platform, read, run: tool, cards: table } = { ...TOOLS, ...tools };
  const quietly = (text: Promise<string>): Promise<string> => text.catch(() => '');
  let hardware: string | null = null, system: string | null = null;
  if (platform === 'win32') {
    [hardware, system] = await Promise.all([
      quietly(tool(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance -ClassName Win32_ComputerSystemProduct).UUID'])).then(idIn),
      quietly(tool(REG, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'])).then((printed) => idIn(valueOf(printed, 'MachineGuid'))),
    ]);
  } else if (platform === 'darwin') {
    const printed = await quietly(tool('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']));
    hardware = idIn(printed.split('\n').find((line) => line.includes('"IOPlatformUUID"')) ?? '');
  } else {
    system = idIn(await quietly(read('/etc/machine-id')));
  }
  let cards: string[] = [];
  try { cards = cardsOf(table()); } catch { /* none can be read */ }
  return { ...(hardware !== null && { hardware: hashOfId('hardware', hardware) }), ...(system !== null && { system: hashOfId('system', system) }), ...(cards.length > 0 && { cards }) };
}

let read: Promise<MachineMark> | null = null;

/**
 * The mark of the machine this program runs on. It is read once: a machine stays the same while a program runs.
 * `again`: it is read anew, for a kind that could not be read the first time.
 */
export function thisMachine(again = false): Promise<MachineMark> {
  if (again) read = null;
  read ??= machineMark();
  return read;
}

/** What was read from a note: only hashes as this program writes them. */
export function readMachineMark(value: unknown): MachineMark {
  const { hardware, system, cards } = (typeof value === 'object' && value !== null ? value : {}) as { hardware?: unknown; system?: unknown; cards?: unknown };
  const hash = (one: unknown): one is string => typeof one === 'string' && /^[0-9a-f]{64}$/.test(one);
  const known = Array.isArray(cards) ? cards.filter(hash).slice(0, MOST_CARDS) : [];
  return { ...(hash(hardware) && { hardware }), ...(hash(system) && { system }), ...(known.length > 0 && { cards: known }) };
}

/** Does the mark tell anything at all? */
export const tellsMachine = (mark: MachineMark): boolean => mark.hardware !== undefined || mark.system !== undefined || (mark.cards ?? []).length > 0;

/**
 * Is this the machine the mark was taken on? The machine itself decides where both marks have it. Where they don't,
 * another installed system is another computer, and a network card that was there before says that it is the same one.
 * Null: nothing can be compared, or the machine can't be asked and none of its cards is there, so nothing is known.
 */
export function sameMachine(kept: MachineMark, now: MachineMark): boolean | null {
  if (kept.hardware !== undefined && now.hardware !== undefined) return kept.hardware === now.hardware;
  const system = kept.system !== undefined && now.system !== undefined;
  if (system && kept.system !== now.system) return false;
  const cards = kept.cards ?? [];
  if (cards.length > 0) return cards.some((one) => (now.cards ?? []).includes(one)) ? true : null;
  return system ? true : null;
}

/**
 * What is known of a machine that was found to be the same: what can be read now, each kind that can't and that the mark
 * held, and the cards of both, a new one first.
 */
export function learnedMachine(kept: MachineMark, now: MachineMark): MachineMark {
  const before = kept.cards ?? [];
  const cards = [...(now.cards ?? []).filter((one) => !before.includes(one)), ...before].slice(0, MOST_CARDS);
  const { cards: _cards, ...ids } = { ...kept, ...now };
  return { ...ids, ...(cards.length > 0 && { cards }) };
}

/** Do two marks hold the same? */
export const sameMark = (one: MachineMark, other: MachineMark): boolean => one.hardware === other.hardware && one.system === other.system && (one.cards ?? []).join() === (other.cards ?? []).join();
