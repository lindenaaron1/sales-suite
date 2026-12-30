import { BlockList, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

/** One address of this computer in a private network, with the size of that network. */
export interface OwnAddress {
  /** The name the system gives the network card, such as `Wi-Fi` or `en0`. */
  readonly name: string;
  readonly address: string;
  /** How many leading bits of the address name the network. */
  readonly bits: number;
}

export type NetworkTable = ReturnType<typeof networkInterfaces>;

/** A network card as the system describes it. `type`: the system's number for the kind of card (23 a dial-up line, 131 a tunnel). */
export interface NetworkCard { readonly name: string; readonly description: string; readonly type: number }

const PRIVATE = new BlockList();
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]] as const) PRIVATE.addSubnet(net, bits, 'ipv4');

/** Node gives an IPv4 address as `::ffff:1.2.3.4` when a socket listens for both kinds. */
export const plainAddress = (address = ''): string => /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1] ?? address;

/** An IPv4 address that only exists inside a home or an office. Addresses of internet providers' own networks (100.64.x) are not among them. */
export const isPrivate = (address: string | undefined): boolean => isIPv4(plainAddress(address)) && PRIVATE.check(plainAddress(address), 'ipv4');

/** Connections to somewhere far away that look like a network card: they are not this office. */
const TUNNEL = /^(utun|tun|tap|wg|ppp|ipsec|zt|feth|vnic|tailscale|gpd|cscotun|nordlynx|proton)|TAP-|Wintun|WireGuard|OpenVPN|Tailscale|ZeroTier|Hamachi|AnyConnect|Cisco|PANGP|GlobalProtect|Fortinet|SonicWall|Juniper|Pulse|Ivanti|Check Point|WAN Miniport|\bVPN\b/i;
/** Networks that exist only inside this computer, for its virtual machines and containers. */
const INSIDE = /^(docker|br-|veth(?!ernet)|virbr|vmnet|vboxnet|bridge|llw|awdl|anpi)|VMware Network Adapter|VirtualBox Host-Only/i;
/** The same, told by the hardware address: a host-only card, or the inner switch of Windows' own virtual machines. A real card behind such a switch has another hardware address. */
const insideByCard = (name: string, mac: string): boolean => /^0a:00:27/i.test(mac) || (/^vEthernet/i.test(name) && /^00:15:5d/i.test(mac));
/** On Windows a card of a program for far connections is called "Ethernet 3" or the like: only its description, or its kind, gives it away. */
const notAnOffice = (card: NetworkCard | undefined): boolean => card !== undefined && (TUNNEL.test(card.description) || INSIDE.test(card.description) || card.type === 23 || card.type === 53 || card.type === 131);

/**
 * The addresses of this computer that an office door may be opened on: IPv4 in a private range, on a real network card,
 * in a network with room for more than two computers. Tunnels, networks inside this computer and everything public are left out.
 * Whether the system calls the network public is asked separately (`windows.ts`). `cards`: what the system says about its cards, where it can be asked.
 */
export function officeAddresses(table: NetworkTable = networkInterfaces(), cards: readonly NetworkCard[] = []): OwnAddress[] {
  const all: OwnAddress[] = [];
  for (const [name, list] of Object.entries(table)) {
    for (const { address, family, cidr, mac, internal } of list ?? []) {
      const bits = Number(cidr?.split('/')[1] ?? Number.NaN);
      if (internal || family !== 'IPv4' || !isPrivate(address) || !(bits >= 8 && bits <= 30)) continue;
      if (mac === '00:00:00:00:00:00' || TUNNEL.test(name) || INSIDE.test(name) || insideByCard(name, mac) || notAnOffice(cards.find((card) => card.name === name))) continue;
      all.push({ name, address, bits });
    }
  }
  return all.sort((a, b) => a.address.localeCompare(b.address));
}

/** Has this computer any address at all on a real network card, of whatever kind? Then it is connected, even when no office door can be opened on it. */
export function isConnected(table: NetworkTable = networkInterfaces(), cards: readonly NetworkCard[] = []): boolean {
  return Object.entries(table).some(([name, list]) => (list ?? []).some(({ internal, mac, address }) =>
    !internal && mac !== '00:00:00:00:00:00' && !/^(fe80:|169\.254\.)/i.test(address) && !TUNNEL.test(name) && !INSIDE.test(name) && !insideByCard(name, mac) && !notAnOffice(cards.find((card) => card.name === name))));
}

const networkOf = ({ address, bits }: Pick<OwnAddress, 'address' | 'bits'>): BlockList => {
  const net = new BlockList();
  net.addSubnet(address, bits, 'ipv4');
  return net;
};

/** Is an address in the same network as one of this computer's own? */
export const inNetworkOf = (address: string, own: Pick<OwnAddress, 'address' | 'bits'>): boolean => isIPv4(plainAddress(address)) && networkOf(own).check(plainAddress(address), 'ipv4');

/**
 * May a connection come in at the office door? `from`: the other end. `mine`: the address of this computer it came to.
 * Only from the network of exactly that address: a sender's address can't be made up from outside that network.
 */
export function mayComeIn(from: string | undefined, mine: string | undefined, addresses: readonly OwnAddress[]): boolean {
  const own = addresses.find((one) => one.address === plainAddress(mine));
  return own !== undefined && isPrivate(from) && inNetworkOf(from!, own);
}

const toNumber = (address: string): number => address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
const toAddress = (n: number): string => [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join('.');

/** The network of an address as a text, such as `192.168.1.0/24`. */
export function rangeOf({ address, bits }: Pick<OwnAddress, 'address' | 'bits'>): string {
  const size = 2 ** (32 - bits);
  return `${toAddress(Math.floor(toNumber(address) / size) * size)}/${bits}`;
}

/**
 * The other addresses a computer in the same network can have, at most 254: the whole network when it is small, else the
 * 256 addresses around `near` (the last place the main computer was seen at, or this computer's own address).
 */
export function neighbours(own: OwnAddress, near = own.address): string[] {
  const size = 2 ** (32 - Math.max(own.bits, 24));
  const around = inNetworkOf(near, own) ? near : own.address;
  const first = Math.floor(toNumber(around) / size) * size;
  const found: string[] = [];
  for (let n = first + 1; n < first + size - 1; n++) if (toAddress(n) !== own.address) found.push(toAddress(n));
  return found;
}

/** The addresses nearest to one of them first. */
export const nearestFirst = (addresses: readonly string[], to: string): string[] => [...addresses].sort((a, b) => Math.abs(toNumber(a) - toNumber(to)) - Math.abs(toNumber(b) - toNumber(to)));

const same = (a: readonly OwnAddress[], b: readonly OwnAddress[]): boolean => a.length === b.length && a.every((one, i) => one.name === b[i]!.name && one.address === b[i]!.address && one.bits === b[i]!.bits);
/** Did the addresses of this computer change? */
export const addressesChanged = (before: readonly OwnAddress[], now: readonly OwnAddress[]): boolean => !same(before, now);
