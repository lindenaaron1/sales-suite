import { describe, expect, it } from 'vitest';
import { cardsOf, hashOfId, idIn, learnedMachine, machineMark, readMachineMark, sameMachine, sameMark, tellsMachine, thisMachine, type MachineTools } from '../../src/server/office/machine.js';

const HASH = /^[0-9a-f]{64}$/;
const ONE = '4c4c4544-0042-3510-8054-b7c04f4a3632', OTHER = '9f1c2e7a-55d0-4b61-a3f2-0c1d2e3f4a5b';
const REG_PRINTED = `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    ${OTHER}\r\n\r\n`;
const MAC_PRINTED = `+-o J314sAP  <class IOPlatformExpertDevice, id 0x100000252, registered, matched, active, busy 0 (5 ms), retain 39>
    {
      "manufacturer" = <"Apple Inc.">
      "IOPlatformSerialNumber" = "C02XXXXXXXXX"
      "IOPlatformUUID" = "${ONE.toUpperCase()}"
    }
`;

describe('the mark of the machine a main computer runs on', () => {
  it('finds an id in what the system printed, and takes none that many machines share', () => {
    expect(idIn(`\r\n${ONE.toUpperCase()}\r\n`)).toBe(ONE.replace(/-/g, ''));
    expect(idIn('0123456789abcdef0123456789abcdef\n')).toBe('0123456789abcdef0123456789abcdef');
    for (const none of ['', 'Access is denied.', '00000000-0000-0000-0000-000000000000', 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', '03000200-0400-0500-0006-000700080009']) expect(idIn(none), none).toBeNull();
  });

  it('keeps hashes only, another one for each kind', () => {
    expect(hashOfId('hardware', ONE)).toMatch(HASH);
    expect(hashOfId('hardware', ONE)).toBe(hashOfId('hardware', ONE));
    expect(hashOfId('hardware', ONE)).not.toBe(hashOfId('system', ONE));
    expect(hashOfId('hardware', ONE)).not.toContain(ONE.slice(0, 8));
  });

  it('asks Windows for the id of the machine and of the installed system, each by itself', async () => {
    const ran: string[] = [];
    const windows: Partial<MachineTools> = {
      platform: 'win32', cards: () => ({}),
      run: async (file, words) => { ran.push(`${file.split('\\').at(-1)} ${words.join(' ')}`); return file.endsWith('reg.exe') ? REG_PRINTED : `${ONE.toUpperCase()}\r\n`; },
    };
    expect(await machineMark(windows)).toEqual({ hardware: hashOfId('hardware', ONE.replace(/-/g, '')), system: hashOfId('system', OTHER.replace(/-/g, '')) });
    expect(ran.sort()).toEqual(['powershell.exe -NoProfile -NonInteractive -Command (Get-CimInstance -ClassName Win32_ComputerSystemProduct).UUID', 'reg.exe query HKLM\\SOFTWARE\\Microsoft\\Cryptography /v MachineGuid']);
    // One of the two can't be asked, or the maker of the machine never gave it an id: the other still tells.
    expect(await machineMark({ ...windows, run: async (file) => { if (!file.endsWith('reg.exe')) throw new Error('blocked'); return REG_PRINTED; } })).toEqual({ system: hashOfId('system', OTHER.replace(/-/g, '')) });
    expect(await machineMark({ ...windows, run: async (file) => (file.endsWith('reg.exe') ? 'ERROR: Access is denied.' : 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF') })).toEqual({});
  });

  it('asks a Mac for the id of the machine, and a Linux computer for the id of its system', async () => {
    const ran: string[] = [];
    const cards = () => ({});
    expect(await machineMark({ platform: 'darwin', cards, run: async (file, words) => { ran.push(`${file} ${words.join(' ')}`); return MAC_PRINTED; } })).toEqual({ hardware: hashOfId('hardware', ONE.replace(/-/g, '')) });
    expect(ran).toEqual(['/usr/sbin/ioreg -rd1 -c IOPlatformExpertDevice']);
    // The serial number that stands beside it is never taken.
    expect(await machineMark({ platform: 'darwin', cards, run: async () => MAC_PRINTED.replace(/.*IOPlatformUUID.*\n/, '') })).toEqual({});
    const read: string[] = [];
    expect(await machineMark({ platform: 'linux', cards, read: async (file) => { read.push(file); return '0123456789abcdef0123456789abcdef\n'; } })).toEqual({ system: hashOfId('system', '0123456789abcdef0123456789abcdef') });
    expect(read).toEqual(['/etc/machine-id']);
    // What can't be read is left out, and nothing is thrown: "can't tell" never counts as another computer.
    expect(await machineMark({ platform: 'linux', cards, read: async () => { throw new Error('no such file'); } })).toEqual({});
    expect(await machineMark({ platform: 'darwin', cards, run: async () => { throw new Error('not found'); } })).toEqual({});
    // The network cards are a sign of their own, also when nothing else can be read, and a list that can't be had is none.
    const table = { en0: [{ mac: '3c:22:fb:00:00:01', internal: false }] };
    expect(await machineMark({ platform: 'darwin', cards: () => table, run: async () => { throw new Error('not found'); } })).toEqual({ cards: [hashOfId('card', '3c:22:fb:00:00:01')] });
    expect(await machineMark({ platform: 'darwin', cards: () => table, run: async () => MAC_PRINTED })).toEqual({ hardware: hashOfId('hardware', ONE.replace(/-/g, '')), cards: [hashOfId('card', '3c:22:fb:00:00:01')] });
    expect(await machineMark({ platform: 'linux', cards: () => { throw new Error('blocked'); }, read: async () => '' })).toEqual({});
  });

  it('takes of the network cards only a hardware address of their own, as a hash', () => {
    const own = (mac: string, internal = false) => [{ mac, internal }, { mac, internal }];
    const cards = cardsOf({
      Ethernet: own('3C:22:FB:00:00:02'), 'Wi-Fi': own('3c:22:fb:00:00:01'),
      // Not a card of the machine: the computer's own inner address, no address, one that a program made up, one for a group, and a made-up card that is the same on every computer.
      lo: own('00:00:00:00:00:00', true), inner: own('3c:22:fb:00:00:03', true), tunnel: own('00:00:00:00:00:00'), private: own('da:a1:19:00:00:05'), made: own('02:42:ac:11:00:02'),
      group: own('01:00:5e:00:00:01'), shared: own('00:50:56:c0:00:08'), odd: own('not an address'), none: undefined,
    });
    expect(cards).toEqual([hashOfId('card', '3c:22:fb:00:00:01'), hashOfId('card', '3c:22:fb:00:00:02')].sort());
    for (const one of cards) expect(one).toMatch(HASH);
    expect(cards.join()).not.toContain('3c22fb');
    expect(cardsOf({})).toEqual([]);
    // Never more than a note should hold.
    const many = Object.fromEntries(Array.from({ length: 40 }, (_unused, at) => [`card${at}`, own(`3c:22:fb:00:01:${at.toString(16).padStart(2, '0')}`)]));
    expect(cardsOf(many)).toHaveLength(16);
  });

  it('reads this very computer without changing anything, and gets hashes or nothing', async () => {
    const mark = await machineMark();
    for (const value of [mark.hardware, mark.system, ...(mark.cards ?? [])]) if (value !== undefined) expect(value).toMatch(HASH);
    expect(Object.keys(mark).every((kind) => kind === 'hardware' || kind === 'system' || kind === 'cards')).toBe(true);
    // The same computer gives the same mark every time.
    expect(sameMachine(mark, await machineMark())).not.toBe(false);
    // While a program runs it is read once, and anew only when that is asked for.
    const first = thisMachine();
    expect(thisMachine()).toBe(first);
    const second = thisMachine(true);
    expect(second).not.toBe(first);
    expect(thisMachine()).toBe(second);
    expect(sameMachine(await first, await second)).not.toBe(false);
  }, 90_000);

  it('takes from a note only what is a hash', () => {
    const hardware = hashOfId('hardware', ONE), system = hashOfId('system', OTHER);
    expect(readMachineMark({ hardware, system, more: 1 })).toEqual({ hardware, system });
    expect(readMachineMark({ hardware: ONE, system: 7 })).toEqual({});
    for (const none of [null, undefined, 'text', 5, []]) expect(readMachineMark(none)).toEqual({});
    const card = hashOfId('card', '3c:22:fb:00:00:01');
    expect(readMachineMark({ system, cards: [card, 'no hash', 7, null] })).toEqual({ system, cards: [card] });
    expect(readMachineMark({ system, cards: 'no list' })).toEqual({ system });
    expect(readMachineMark({ cards: Array.from({ length: 40 }, () => card) }).cards).toHaveLength(16);
  });

  it('compares two marks: the machine decides where both have it, else the installed system, else nothing is known', () => {
    const a = hashOfId('hardware', ONE), b = hashOfId('hardware', OTHER), s = hashOfId('system', ONE), t = hashOfId('system', OTHER);
    expect(sameMachine({ hardware: a, system: s }, { hardware: a, system: s })).toBe(true);
    // The system was put on anew on the same machine: still the same computer.
    expect(sameMachine({ hardware: a, system: s }, { hardware: a, system: t })).toBe(true);
    // A copy of the whole disk on another machine takes the id of the system along: the machine tells.
    expect(sameMachine({ hardware: a, system: s }, { hardware: b, system: s })).toBe(false);
    // Where the machine has no id of its own, a copied data folder is known by the system.
    expect(sameMachine({ system: s }, { system: t })).toBe(false);
    expect(sameMachine({ system: s }, { system: s })).toBe(true);
    expect(sameMachine({ hardware: a, system: s }, { system: t })).toBe(false);
    // Nothing to compare: nothing is known, which is never "another computer".
    for (const [kept, now] of [[{}, {}], [{}, { hardware: a }], [{ hardware: a }, {}], [{ hardware: a }, { system: s }]] as const) expect(sameMachine(kept, now)).toBeNull();
  });

  it('takes a network card that was there before as a sign when the machine can not be asked, and knows nothing when none is there', () => {
    const a = hashOfId('hardware', ONE), b = hashOfId('hardware', OTHER), s = hashOfId('system', ONE), t = hashOfId('system', OTHER);
    const [c1, c2, c3] = ['01', '02', '03'].map((end) => hashOfId('card', `3c:22:fb:00:00:${end}`)) as [string, string, string];
    // The machine itself decides where both marks have it, whatever the cards say.
    expect(sameMachine({ hardware: a, cards: [c1] }, { hardware: a, cards: [c3] })).toBe(true);
    expect(sameMachine({ hardware: a, cards: [c1] }, { hardware: b, cards: [c1] })).toBe(false);
    // The machine can't be asked at this start. One card of before is enough.
    expect(sameMachine({ hardware: a, system: s, cards: [c1, c2] }, { system: s, cards: [c3, c2] })).toBe(true);
    expect(sameMachine({ hardware: a, cards: [c1] }, { cards: [c1] })).toBe(true);
    // None of them is there: a copy of the whole disk on another machine looks just so. Nothing is known, and a person is asked.
    expect(sameMachine({ hardware: a, system: s, cards: [c1, c2] }, { system: s, cards: [c3] })).toBeNull();
    expect(sameMachine({ hardware: a, system: s, cards: [c1] }, { system: s })).toBeNull();
    expect(sameMachine({ system: s, cards: [c1] }, { system: s, cards: [] })).toBeNull();
    expect(sameMachine({ hardware: a, cards: [c1] }, {})).toBeNull();
    // Another installed system is another computer, also with a card of before.
    expect(sameMachine({ system: s, cards: [c1] }, { system: t, cards: [c1] })).toBe(false);
    // A mark from before the cards were kept is compared as ever.
    expect(sameMachine({ system: s }, { system: s, cards: [c1] })).toBe(true);
    expect(sameMachine({}, { cards: [c1] })).toBeNull();

    // What is known after the same computer was found: what can be read now, what the mark held beside it, and the cards of both, a new one first.
    expect(learnedMachine({ hardware: a, system: s, cards: [c1, c2] }, { system: s, cards: [c2, c3] })).toEqual({ hardware: a, system: s, cards: [c3, c1, c2] });
    expect(learnedMachine({ hardware: a, system: s }, { hardware: a, system: t })).toEqual({ hardware: a, system: t });
    expect(learnedMachine({}, { system: s })).toEqual({ system: s });
    expect(learnedMachine({ cards: [c1] }, {})).toEqual({ cards: [c1] });
    const full = Array.from({ length: 16 }, (_unused, at) => hashOfId('card', `3c:22:fb:00:02:${at.toString(16).padStart(2, '0')}`));
    expect(learnedMachine({ cards: full }, { cards: [c1] }).cards).toEqual([c1, ...full.slice(0, 15)]);
    // A mark that was learned again without anything new is the same mark: nothing is written for it.
    const kept = { hardware: a, system: s, cards: [c3, c1, c2] };
    expect(sameMark(learnedMachine(kept, { hardware: a, system: s, cards: [c1, c2, c3] }), kept)).toBe(true);
    expect(sameMark(kept, { ...kept, cards: [c1, c2, c3] })).toBe(false);
    expect(sameMark(kept, { ...kept, system: t })).toBe(false);
    expect(tellsMachine({})).toBe(false);
    expect(tellsMachine({ cards: [] })).toBe(false);
    for (const mark of [{ hardware: a }, { system: s }, { cards: [c1] }]) expect(tellsMachine(mark)).toBe(true);
  });
});
