import { describe, expect, it } from 'vitest';
import { allowedByWindows, firewallFor, firewallHint, hardwareAddress, kindOf, readWindowsAnswer, WINDOWS_WORDS, windowsScript, type WindowsAnswer } from '../../src/server/office/windows.js';

const own = [{ name: 'Wi-Fi', address: '192.168.1.20', bits: 24 }, { name: 'Ethernet', address: '10.4.7.9', bits: 16 }, { name: 'vEthernet (Real)', address: '192.168.50.4', bits: 24 }];
const firewallOn = { 1: { on: true, blockAll: false }, 2: { on: true, blockAll: false }, 4: { on: true, blockAll: false } };
const answer = (more: Partial<WindowsAnswer> = {}): WindowsAnswer => ({ networks: [{ alias: 'Wi-Fi', category: 1 }, { alias: 'Ethernet', category: 0 }], rules: [], profiles: firewallOn, ...more });

describe('what Windows says about the network and its firewall', () => {
  it('reads what PowerShell printed, also with one entry instead of a list', () => {
    const profiles = { 1: { on: true, blockAll: false }, 2: { on: true, blockAll: true }, 4: { on: false, blockAll: false } };
    const printed = JSON.stringify({ networks: { alias: 'Wi-Fi%202', category: 1 }, rules: [{ allow: 1, protocol: 6, profiles: 2 }], profiles });
    // An answer that says nothing about cards and routers: no card is known, and the routers could not be asked.
    expect(readWindowsAnswer(printed)).toEqual({ networks: [{ alias: 'Wi-Fi 2', category: 1 }], cards: [], rules: [{ allow: 1, protocol: 6, profiles: 2 }], profiles, firewallRead: true });
    expect(readWindowsAnswer('')).toBeNull();
    expect(readWindowsAnswer('Get-NetConnectionProfile : Access denied')).toBeNull();
    expect(readWindowsAnswer('{"networks":[]}')).toBeNull();
  });

  it('reads the cards with their descriptions and the routers with their hardware addresses', () => {
    const printed = JSON.stringify({
      networks: [{ alias: 'Wi-Fi', category: 1 }, { alias: 'Ethernet%203', category: 2 }],
      cards: [{ name: 'Wi-Fi', description: 'Intel(R)%20Wi-Fi%206%20AX201', type: 71 }, { name: 'Ethernet%203', description: 'TAP-Windows%20Adapter%20V9', type: 6 }],
      // Windows writes hardware addresses with dashes and capital letters. A router it has not heard from yet has none, or only zeros.
      gateways: [{ alias: 'Wi-Fi', mac: 'A4-91-B1-00-0C-01' }, { alias: 'Ethernet%203', mac: '' }, { alias: 'Other', mac: '00-00-00-00-00-00' }],
      rules: [], profiles: {}, firewall: false,
    });
    expect(readWindowsAnswer(printed)).toEqual({
      networks: [{ alias: 'Wi-Fi', category: 1 }, { alias: 'Ethernet 3', category: 2 }],
      cards: [{ name: 'Wi-Fi', description: 'Intel(R) Wi-Fi 6 AX201', type: 71 }, { name: 'Ethernet 3', description: 'TAP-Windows Adapter V9', type: 6 }],
      // A router without a hardware address is there, only not seen: that is not the same as no router.
      gateways: [{ alias: 'Wi-Fi', mac: 'a4:91:b1:00:0c:01' }, { alias: 'Ethernet 3', mac: null }, { alias: 'Other', mac: null }],
      rules: [], profiles: {}, firewallRead: false,
    });
    // One router, printed without a list around it. And routers that could not be asked at all are not the same as none.
    expect(readWindowsAnswer(JSON.stringify({ networks: [], gateways: { alias: 'Wi-Fi', mac: 'a4-91-b1-0-c-1' }, rules: [], profiles: {} }))?.gateways).toEqual([{ alias: 'Wi-Fi', mac: 'a4:91:b1:00:0c:01' }]);
    expect(readWindowsAnswer(JSON.stringify({ networks: [], gateways: [], rules: [], profiles: {} }))?.gateways).toEqual([]);
    expect(readWindowsAnswer(JSON.stringify({ networks: [], gateways: null, rules: [], profiles: {} }))).not.toHaveProperty('gateways');
    // A name that is no text of the expected kind does no harm.
    expect(readWindowsAnswer(JSON.stringify({ networks: [{ alias: '%E0%A4%A', category: 1 }], rules: [], profiles: {} }))?.networks).toEqual([{ alias: '', category: 1 }]);
  });

  it('asks in plain text, takes a missing way out for an answer, and changes nothing', () => {
    for (const firewall of [true, false]) {
      const script = windowsScript(firewall);
      // The text is handed over as it is: a double quote in it would be cut away on the way.
      expect(script).not.toContain('"');
      expect(script).toContain('Get-NetConnectionProfile');
      expect(script.includes('HNetCfg.FwPolicy2')).toBe(firewall);
      // No route out of the network is "no router". Only another error means that the routers could not be asked.
      expect(script).toContain("-ErrorAction SilentlyContinue -ErrorVariable e");
      expect(script).toContain("$_.CategoryInfo.Category -ne 'ObjectNotFound'");
      // Reading only: nothing that sets, adds, removes or switches anything.
      expect(script).not.toMatch(/\b(Set|Add|Remove|Enable|Disable|Restart|Stop|Start|Clear|Invoke)-[A-Z]\w+|\bNew-(?!Object -ComObject HNetCfg\.FwPolicy2\b)/);
    }
  });

  it('knows a hardware address when it sees one', () => {
    expect(hardwareAddress('A4-91-B1-00-0C-01')).toBe('a4:91:b1:00:0c:01');
    expect(hardwareAddress(' a4:91:b1:0:c:1 ')).toBe('a4:91:b1:00:0c:01');
    for (const none of ['', '00-00-00-00-00-00', '(incomplete)', 'a4:91:b1:00:0c', 'a4:91:b1:00:0c:01:02', 'a4:91:b1:00:0c:zz', 'a4:91:b1:00:0c:001']) expect(hardwareAddress(none)).toBeNull();
  });

  it('opens a door only in a network that Windows calls private or the network of a firm', () => {
    expect(kindOf(answer(), 'Wi-Fi')).toBe('private');
    expect(kindOf(answer(), 'Ethernet')).toBe('public');
    expect(kindOf(answer({ networks: [{ alias: 'Wi-Fi', category: 2 }] }), 'Wi-Fi')).toBe('domain');
    expect(kindOf(answer(), 'vEthernet (Real)')).toBeNull();
    const { allowed, inPublic, unnamed } = allowedByWindows(own, answer());
    expect(allowed.map((one) => one.name)).toEqual(['Wi-Fi']);
    expect(inPublic.map((one) => one.name)).toEqual(['Ethernet']);
    // A card Windows has no entry for: it may still be finding out which network that is.
    expect(unnamed.map((one) => one.name)).toEqual(['vEthernet (Real)']);
  });

  it('opens no door at all while Windows has not answered, or for a kind of network it does not know', () => {
    expect(allowedByWindows(own, null)).toEqual({ allowed: [], inPublic: [], unnamed: [] });
    const strange = allowedByWindows(own, answer({ networks: [{ alias: 'Wi-Fi', category: 7 }] }));
    expect(strange.allowed).toEqual([]);
    expect(strange.inPublic).toEqual([]);
  });

  it('tells what the firewall does with a connection that comes in', () => {
    expect(firewallFor(answer(), 'private')).toBe('not-asked');
    expect(firewallFor(answer({ rules: [{ allow: 1, protocol: 6, profiles: 2 }, { allow: 1, protocol: 17, profiles: 2 }] }), 'private')).toBe('lets-in');
    expect(firewallFor(answer({ rules: [{ allow: 1, protocol: 256, profiles: 2_147_483_647 }] }), 'domain')).toBe('lets-in');
    // A rule for public networks only, or for another protocol, says nothing about this office.
    expect(firewallFor(answer({ rules: [{ allow: 1, protocol: 6, profiles: 4 }] }), 'private')).toBe('not-asked');
    expect(firewallFor(answer({ rules: [{ allow: 1, protocol: 17, profiles: 2 }] }), 'private')).toBe('not-asked');
    // What somebody who is no administrator gets, whatever they press: rules that block. They win over one that lets in.
    expect(firewallFor(answer({ rules: [{ allow: 1, protocol: 6, profiles: 2 }, { allow: 0, protocol: 6, profiles: 7 }] }), 'private')).toBe('blocks');
    expect(firewallFor(answer({ profiles: { ...firewallOn, 2: { on: true, blockAll: true } }, rules: [{ allow: 1, protocol: 6, profiles: 2 }] }), 'private')).toBe('lets-nobody-in');
    expect(firewallFor(answer({ profiles: { ...firewallOn, 2: { on: false, blockAll: false } } }), 'private')).toBe('lets-in');
    expect(firewallFor(answer({ rules: [{ allow: 0, protocol: 6, profiles: 2 }] }), 'domain')).toBe('not-asked');
  });

  it('says nothing about a firewall that could not be asked', () => {
    // A firm's rules or another security program have switched it off: the networks are known all the same, and the door may open.
    const unread = readWindowsAnswer(JSON.stringify({ networks: [{ alias: 'Wi-Fi', category: 1 }], rules: [], profiles: {}, firewall: false }))!;
    expect(allowedByWindows(own, unread).allowed.map((one) => one.name)).toEqual(['Wi-Fi']);
    expect(firewallFor(unread, 'private')).toBe('unknown');
    expect(firewallFor(unread, 'domain')).toBe('unknown');
    expect(firewallFor(answer({ firewallRead: true }), 'private')).toBe('not-asked');
  });

  it('tells the person to let in private networks only, before Windows asks and after', () => {
    expect(firewallHint('win32')).toContain('If the question shows boxes, tick "Private networks" only, then press Allow.');
    expect(firewallHint('win32')).toContain('Node.js JavaScript Runtime');
    expect(firewallHint('darwin')).toContain('"node"');
    expect(firewallHint('linux')).toBeNull();
    expect(WINDOWS_WORDS['not-asked']).toContain('tick "Private networks" only, then press Allow');
    expect(WINDOWS_WORDS.blocks).toContain('tick Private only');
    for (const sentence of Object.values(WINDOWS_WORDS)) expect(sentence).not.toMatch(/public and private|Public and private/);
  });
});
