import { describe, expect, it } from 'vitest';
import { markOf, neighboursOfLinux, neighboursOfMac, routersByWindows, routersOf, routesOfLinux, routesOfMac, sameNetwork, type NetworkTools } from '../../src/server/office/network.js';

const MAC_ROUTES = `Routing tables

Internet:
Destination        Gateway            Flags               Netif Expire
default            192.168.1.1        UGScg                 en0
default            link#17            UCSIg           bridge100      !
default            10.4.0.1           UGScIg                en7
127                127.0.0.1          UCS                   lo0
169.254            link#11            UCS                   en0      !
192.168.1          link#11            UCS                   en0      !
192.168.1.1/32     link#11            UCS                   en0      !
192.168.1.1        a4:91:b1:0:c:1     UHLWIir               en0   1178
`;
const MAC_NEIGHBOURS = `? (192.168.1.1) at a4:91:b1:0:c:1 on en0 ifscope [ethernet]
? (192.168.1.34) at (incomplete) on en0 ifscope [ethernet]
? (10.4.0.1) at 0:1c:42:aa:bb:cc on en7 ifscope [ethernet]
? (224.0.0.251) at 1:0:5e:0:0:fb on en0 ifscope permanent [ethernet]
`;
const LINUX_ROUTES = `Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT
eth0\t00000000\t01001EAC\t0003\t0\t0\t0\t00000000\t0\t0\t0
eth0\t00001EAC\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0
eth1\t007100CB\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0
`;
const LINUX_NEIGHBOURS = `IP address       HW type     Flags       HW address            Mask     Device
172.30.0.1       0x1         0x2         02:42:5E:1F:9A:01     *        eth0
172.30.0.7       0x1         0x0         00:00:00:00:00:00     *        eth0
`;

describe('what tells the network of the office from another one', () => {
  it('takes a network for the same only with the same range of addresses and the same router', () => {
    const office = { net: '192.168.1.0/24', gateway: 'a4:91:b1:00:0c:01' };
    expect(sameNetwork(office, { ...office })).toBe(true);
    // The range that every second home and café has, behind another router.
    expect(sameNetwork(office, { net: '192.168.1.0/24', gateway: '00:1c:42:aa:bb:cc' })).toBe(false);
    expect(sameNetwork(office, { net: '192.168.1.0/24', gateway: null })).toBe(false);
    expect(sameNetwork(office, { net: '192.168.0.0/24', gateway: 'a4:91:b1:00:0c:01' })).toBe(false);
    // A network without a router, as between two computers on one cable.
    expect(sameNetwork({ net: '10.4.0.0/16', gateway: null }, { net: '10.4.0.0/16', gateway: null })).toBe(true);
  });

  it('marks the network of an address by its range and the router of its card', () => {
    const routers = new Map<string, string | null>([['en0', 'a4:91:b1:00:0c:01'], ['en3', null]]);
    expect(markOf({ name: 'en0', address: '192.168.1.20', bits: 24 }, routers)).toEqual({ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:0c:01' });
    // A card without a way out: a network without a router, as between two computers on one cable.
    expect(markOf({ name: 'en7', address: '10.4.7.9', bits: 16 }, routers)).toEqual({ net: '10.4.0.0/16', gateway: null });
    expect(markOf({ name: 'en0', address: '172.20.9.130', bits: 26 }, routers)).toEqual({ net: '172.20.9.128/26', gateway: 'a4:91:b1:00:0c:01' });
    // A router that can't be seen at this moment, or a system that could not be asked: no mark at all. It is never taken for a network without a router.
    expect(markOf({ name: 'en3', address: '192.168.1.20', bits: 24 }, routers)).toBeNull();
    expect(markOf({ name: 'en0', address: '172.20.9.130', bits: 26 }, null)).toBeNull();
  });

  it('reads the routers from what Windows answered, and knows when it could not be asked for them', () => {
    const answer = { networks: [], rules: [], profiles: {} };
    expect(routersByWindows(answer)).toBeNull();
    expect(routersByWindows({ ...answer, gateways: [] })).toEqual(new Map());
    expect(routersByWindows({ ...answer, gateways: [{ alias: 'Wi-Fi', mac: 'a4:91:b1:00:0c:01' }] })).toEqual(new Map([['Wi-Fi', 'a4:91:b1:00:0c:01']]));
    // A router that Windows has not heard from is there, only not seen. With two ways out of one card, the first router that is seen counts.
    expect(routersByWindows({ ...answer, gateways: [{ alias: 'Wi-Fi', mac: null }, { alias: 'Ethernet', mac: null }, { alias: 'Wi-Fi', mac: 'a4:91:b1:00:0c:01' }, { alias: 'Wi-Fi', mac: '00:1c:42:aa:bb:cc' }] }))
      .toEqual(new Map([['Wi-Fi', 'a4:91:b1:00:0c:01'], ['Ethernet', null]]));
  });

  it('reads the tables of a Mac', () => {
    // Only a way out through a router with an address counts, the first one for each card.
    expect(routesOfMac(MAC_ROUTES)).toEqual(new Map([['en0', '192.168.1.1'], ['en7', '10.4.0.1']]));
    // A Mac leaves out leading zeros. A neighbour that has not answered has no hardware address.
    expect(neighboursOfMac(MAC_NEIGHBOURS)).toEqual(new Map([['192.168.1.1', 'a4:91:b1:00:0c:01'], ['10.4.0.1', '00:1c:42:aa:bb:cc'], ['224.0.0.251', '01:00:5e:00:00:fb']]));
    expect(routesOfMac('')).toEqual(new Map());
    expect(neighboursOfMac('arp: no entries')).toEqual(new Map());
  });

  it('reads the tables of a Linux computer', () => {
    expect(routesOfLinux(LINUX_ROUTES)).toEqual(new Map([['eth0', '172.30.0.1']]));
    expect(neighboursOfLinux(LINUX_NEIGHBOURS)).toEqual(new Map([['172.30.0.1', '02:42:5e:1f:9a:01']]));
    expect(routesOfLinux('')).toEqual(new Map());
  });

  it('asks a Mac for its routers, and makes it look for one it has forgotten', async () => {
    const ran: string[] = [], poked: string[] = [];
    let neighbours = '? (10.4.0.1) at 0:1c:42:aa:bb:cc on en7 ifscope [ethernet]\n';
    const tools: Partial<NetworkTools> = {
      platform: 'darwin', wait: async () => undefined,
      run: async (file, words) => { ran.push([file, ...words].join(' ')); return file.endsWith('netstat') ? MAC_ROUTES : neighbours; },
      poke: async (address) => { poked.push(address); neighbours = MAC_NEIGHBOURS; },
    };
    const own = [{ name: 'en0', address: '192.168.1.20', bits: 24 }, { name: 'en7', address: '10.4.7.9', bits: 16 }, { name: 'en9', address: '172.20.1.2', bits: 24 }];
    expect(await routersOf(own, tools)).toEqual(new Map([['en0', 'a4:91:b1:00:0c:01'], ['en7', '00:1c:42:aa:bb:cc']]));
    // With their whole paths, and only the router that was missing is touched: one in the card's own network.
    expect(ran).toEqual(['/usr/sbin/netstat -rn -f inet', '/usr/sbin/arp -an', '/usr/sbin/arp -an']);
    expect(poked).toEqual(['192.168.1.1']);
  });

  it('tells a router that stays silent from no router, and sends nothing beyond the network of a card', async () => {
    const poked: string[] = [];
    const tools: Partial<NetworkTools> = {
      platform: 'darwin', wait: async () => undefined, poke: async (address) => { poked.push(address); },
      // A way out that names a router somewhere else: a tunnel does that.
      run: async (file) => (file.endsWith('netstat') ? 'default 192.168.1.1 UGScg en0\ndefault 8.8.8.8 UGScg en7\n' : ''),
    };
    expect(await routersOf([{ name: 'en0', address: '192.168.1.20', bits: 24 }, { name: 'en7', address: '10.4.7.9', bits: 16 }], tools)).toEqual(new Map([['en0', null]]));
    expect(poked).toEqual(['192.168.1.1', '192.168.1.1', '192.168.1.1']);
  });

  it('asks a Linux computer by its own files, and can not ask where neither way works', async () => {
    const read: string[] = [];
    const linux: Partial<NetworkTools> = { platform: 'linux', wait: async () => undefined, poke: async () => undefined, read: async (file) => { read.push(file); return file.endsWith('route') ? LINUX_ROUTES : LINUX_NEIGHBOURS; } };
    const own = [{ name: 'eth0', address: '172.30.0.2', bits: 24 }, { name: 'eth1', address: '203.0.113.2', bits: 24 }];
    expect(await routersOf(own, linux)).toEqual(new Map([['eth0', '02:42:5e:1f:9a:01']]));
    expect(read).toEqual(['/proc/net/route', '/proc/net/arp']);
    // Windows tells its routers with its other answers. And a tool that fails is "can't tell", not "no router".
    expect(await routersOf(own, { ...linux, platform: 'win32' })).toBeNull();
    expect(await routersOf(own, { ...linux, read: async () => { throw new Error('no such file'); } })).toBeNull();
    expect(await routersOf(own, { platform: 'darwin', run: async () => { throw new Error('not found'); } })).toBeNull();
  });
});
