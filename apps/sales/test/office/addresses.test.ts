import { describe, expect, it } from 'vitest';
import { addressesChanged, isConnected, isPrivate, mayComeIn, nearestFirst, neighbours, officeAddresses, rangeOf, type NetworkCard, type NetworkTable } from '../../src/server/office/addresses.js';

const card = (address: string, bits: number, mac = '3c:22:fb:00:00:01', internal = false) => ({ address, family: 'IPv4', cidr: `${address}/${bits}`, mac, internal, netmask: '' });
const six = (address: string) => ({ address, family: 'IPv6', cidr: `${address}/64`, mac: '3c:22:fb:00:00:01', internal: false, netmask: '', scopeid: 0 });

/** One computer with every kind of network card that turned up: an office Wi-Fi and cable, virtual machines, containers, tunnels, a phone, a server. */
const TABLE = {
  'Wi-Fi': [card('192.168.1.20', 24), six('fe80::1'), six('2600:1700::20')], Ethernet: [card('10.4.7.9', 16)],
  'vEthernet (WSL)': [card('172.27.0.1', 20, '00:15:5d:01:02:03')], 'vEthernet (Real)': [card('192.168.50.4', 24)],
  docker0: [card('172.17.0.1', 16, '02:42:ac:11:00:01')], eth0: [card('172.19.0.2', 16, '02:42:ac:13:00:02')], 'Ethernet 7': [card('192.168.56.1', 24, '0a:00:27:00:00:07')],
  Unknown: [card('10.8.0.2', 24, '00:00:00:00:00:00')], 'Work VPN': [card('10.77.0.2', 24)], Tailscale: [card('100.101.1.2', 32, '00:00:00:00:00:00')], wg0: [card('10.9.0.2', 32)],
  cellular: [card('100.70.1.2', 24)], server: [card('54.1.2.3', 24)], 'point to point': [card('192.168.9.1', 31)], lo: [card('127.0.0.1', 8, '00:00:00:00:00:00', true)],
} as unknown as NetworkTable;

describe('the addresses an office door may open on', () => {
  const own = officeAddresses(TABLE);

  it('keeps private IPv4 addresses on real cards, and nothing else', () => {
    expect(own.map((one) => `${one.name} ${one.address}/${one.bits}`).sort()).toEqual(['Ethernet 10.4.7.9/16', 'Wi-Fi 192.168.1.20/24', 'eth0 172.19.0.2/16', 'vEthernet (Real) 192.168.50.4/24']);
  });

  it('never keeps a public address, an address of a provider, a tunnel, IPv6 or this computer itself', () => {
    for (const address of ['54.1.2.3', '100.70.1.2', '100.101.1.2', '10.9.0.2', '10.77.0.2', '10.8.0.2', '127.0.0.1', 'fe80::1', '2600:1700::20', '172.17.0.1', '172.27.0.1', '192.168.56.1', '192.168.9.1']) {
      expect(own.some((one) => one.address === address), address).toBe(false);
    }
  });

  const cases: readonly [string | undefined, string | undefined, boolean][] = [
    ['192.168.1.77', '192.168.1.20', true], ['::ffff:192.168.1.77', '::ffff:192.168.1.20', true], ['192.168.2.77', '192.168.1.20', false], ['10.4.200.1', '10.4.7.9', true],
    ['10.4.200.1', '192.168.1.20', false], ['10.8.0.9', '10.8.0.2', false], ['8.8.8.8', '192.168.1.20', false], ['::ffff:8.8.8.8', '192.168.1.20', false], ['fe80::99%12', 'fe80::1%12', false],
    ['2600:1700::99', '2600:1700::20', false], ['172.17.0.5', '172.17.0.1', false], ['172.19.0.3', '172.19.0.2', true], [undefined, '192.168.1.20', false], ['192.168.1.77', undefined, false],
    ['100.101.1.3', '100.101.1.2', false], ['127.0.0.1', '192.168.1.20', false], ['192.168.1.20', '192.168.1.20', true], ['54.1.2.9', '54.1.2.3', false],
  ];
  it.each(cases)('a connection from %s to %s comes in: %s', (from, mine, want) => {
    expect(mayComeIn(from, mine, own)).toBe(want);
  });

  it('lets nobody in when no address is allowed', () => {
    expect(mayComeIn('192.168.1.77', '192.168.1.20', [])).toBe(false);
  });

  it('knows the private ranges', () => {
    expect(['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.0.1', '169.254.3.4'].map(isPrivate)).toEqual([true, true, true, true, true]);
    expect(['172.32.0.1', '172.15.0.1', '192.169.0.1', '100.64.0.1', '11.0.0.1', '1.1.1.1', 'localhost', '', undefined].map(isPrivate)).toEqual(Array(9).fill(false));
  });

  it('names the neighbours of a small network, and of a large one only those around a place', () => {
    const small = neighbours({ name: 'Wi-Fi', address: '192.168.1.20', bits: 24 });
    expect(small).toHaveLength(253);
    expect(small).not.toContain('192.168.1.20');
    expect([small[0], small.at(-1)]).toEqual(['192.168.1.1', '192.168.1.254']);
    expect(neighbours({ name: 'x', address: '192.168.1.130', bits: 26 })).toHaveLength(61);
    const large = neighbours({ name: 'Ethernet', address: '10.4.7.9', bits: 16 }, '10.4.200.5');
    expect(large).toHaveLength(254);
    expect(large[0]).toBe('10.4.200.1');
    // A place in another network is no reason to look there.
    expect(neighbours({ name: 'Ethernet', address: '10.4.7.9', bits: 16 }, '8.8.8.8')[0]).toBe('10.4.7.1');
  });

  it('leaves out the card of a program for far connections, which Windows calls like any other card', () => {
    // What such programs call their cards. The name of the card says nothing: "Ethernet 3", "Local Area Connection".
    const programs = [
      'Cisco AnyConnect Secure Mobility Client Virtual Miniport Adapter for Windows x64', 'TAP-Windows Adapter V9', 'Wintun Userspace Tunnel', 'WireGuard Tunnel', 'OpenVPN Data Channel Offload',
      'PANGP Virtual Ethernet Adapter Secure', 'GlobalProtect Virtual Adapter', 'Fortinet Virtual Ethernet Adapter (NDIS 6.30)', 'SonicWall NetExtender Adapter', 'Juniper Networks Virtual Adapter',
      'Pulse Secure', 'Ivanti Secure Access', 'Check Point Virtual Network Adapter For Endpoint VPN Client', 'WAN Miniport (IKEv2)', 'Tailscale Tunnel', 'ZeroTier Virtual Port',
      'VMware Network Adapter VMnet8', 'VirtualBox Host-Only Ethernet Adapter',
    ];
    const table = { 'Wi-Fi': [card('192.168.1.20', 24)], 'Ethernet 3': [card('10.99.0.5', 24, '00:05:9a:3c:7a:00')] } as unknown as NetworkTable;
    for (const description of programs) {
      const cards: NetworkCard[] = [{ name: 'Wi-Fi', description: 'Intel(R) Wi-Fi 6 AX201 160MHz', type: 71 }, { name: 'Ethernet 3', description, type: 6 }];
      expect(officeAddresses(table, cards).map((one) => one.name), description).toEqual(['Wi-Fi']);
    }
    // A dial-up line, a card that exists only in a program, and a tunnel, by the kind of card alone.
    for (const type of [23, 53, 131]) expect(officeAddresses(table, [{ name: 'Ethernet 3', description: 'Some Adapter', type }]).map((one) => one.name)).toEqual(['Wi-Fi']);
    // A real card stays, with or without what the system says about it.
    expect(officeAddresses(table, [{ name: 'Ethernet 3', description: 'Realtek PCIe GbE Family Controller', type: 6 }]).map((one) => one.name)).toEqual(['Ethernet 3', 'Wi-Fi']);
    expect(officeAddresses(table, []).map((one) => one.name)).toEqual(['Ethernet 3', 'Wi-Fi']);
    // On a Mac such a card is known by its name.
    const mac = { en0: [card('192.168.1.20', 24)], feth1423: [card('10.147.17.5', 24)], vnic0: [card('10.211.55.2', 24)], utun4: [card('10.8.0.6', 24)] } as unknown as NetworkTable;
    expect(officeAddresses(mac).map((one) => one.name)).toEqual(['en0']);
  });

  it('knows whether the computer is connected at all, apart from whether a door can open', () => {
    const only = (name: string, entry: ReturnType<typeof card> | ReturnType<typeof six>) => ({ lo: [card('127.0.0.1', 8, '00:00:00:00:00:00', true)], [name]: [entry] }) as unknown as NetworkTable;
    expect(isConnected(TABLE)).toBe(true);
    expect(isConnected(only('lo2', card('127.0.0.2', 8, '00:00:00:00:00:00', true)))).toBe(false);
    // An address from the internet, or one of the newer kind: connected, but no office.
    expect(isConnected(only('Ethernet', card('203.0.113.9', 24)))).toBe(true);
    expect(officeAddresses(only('Ethernet', card('203.0.113.9', 24)))).toEqual([]);
    expect(isConnected(only('Wi-Fi', six('2600:1700::20')))).toBe(true);
    // A card that only gave itself an address, a tunnel, and a network inside this computer are no connection.
    expect(isConnected(only('Wi-Fi', card('169.254.7.7', 16)))).toBe(false);
    expect(isConnected(only('Wi-Fi', six('fe80::1')))).toBe(false);
    expect(isConnected(only('wg0', card('10.9.0.2', 24)))).toBe(false);
    expect(isConnected(only('docker0', card('172.17.0.1', 16)))).toBe(false);
    expect(isConnected(only('Ethernet 3', card('10.99.0.5', 24)), [{ name: 'Ethernet 3', description: 'TAP-Windows Adapter V9', type: 6 }])).toBe(false);
  });

  it('names the range of a network, and puts the nearest addresses first', () => {
    expect(rangeOf({ address: '192.168.1.20', bits: 24 })).toBe('192.168.1.0/24');
    expect(rangeOf({ address: '10.4.7.9', bits: 16 })).toBe('10.4.0.0/16');
    expect(rangeOf({ address: '172.20.9.130', bits: 26 })).toBe('172.20.9.128/26');
    expect(rangeOf({ address: '10.200.7.9', bits: 8 })).toBe('10.0.0.0/8');
    expect(nearestFirst(['192.168.1.1', '192.168.1.30', '192.168.1.19', '192.168.1.22'], '192.168.1.20')).toEqual(['192.168.1.19', '192.168.1.22', '192.168.1.30', '192.168.1.1']);
    expect(nearestFirst(['10.4.8.1', '10.4.7.250'], '10.4.7.255')).toEqual(['10.4.8.1', '10.4.7.250']);
  });

  it('notices a new address', () => {
    expect(addressesChanged(own, officeAddresses(TABLE))).toBe(false);
    expect(addressesChanged(own, officeAddresses({ ...TABLE, 'Wi-Fi': [card('192.168.1.21', 24)] } as unknown as NetworkTable))).toBe(true);
    expect(addressesChanged(own, [])).toBe(true);
  });
});
