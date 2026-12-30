import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import type { NetworkCard, OwnAddress } from './addresses.js';

/** What Windows says about its networks and its firewall, as far as it concerns the program file that opens the door. */
export interface WindowsAnswer {
  /** `category`: 0 public, 1 private, 2 the network of a firm (domain). `alias` is the name of the network card. */
  readonly networks: readonly { readonly alias: string; readonly category: number }[];
  /** Every network card with what Windows calls it. A card's own name says little; its description tells a tunnel from a real card. */
  readonly cards?: readonly NetworkCard[];
  /** For each card with a way out of its network: the hardware address of the router there, or null while Windows doesn't know it. Missing: Windows could not be asked for the ways out. */
  readonly gateways?: readonly { readonly alias: string; readonly mac: string | null }[];
  /** Rules for connections coming in to this program file that are switched on. `allow` 1 lets in, 0 blocks. `protocol` 6 is TCP, 256 any. `profiles`: bits 1 domain, 2 private, 4 public. */
  readonly rules: readonly { readonly allow: number; readonly protocol: number; readonly profiles: number }[];
  /** By kind of network (1 domain, 2 private, 4 public): is the firewall on, and is it set to let nobody in at all? */
  readonly profiles: Readonly<Record<string, { readonly on: boolean; readonly blockAll: boolean }>>;
  /** False: the firewall was not asked this time, or it could not be asked. Then `rules` and `profiles` say nothing. */
  readonly firewallRead?: boolean;
}

/** With its whole path: Windows looks for a bare name in the current folder first, where another program could have it. */
const POWERSHELL = win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Reading needs no administrator rights. Nothing is changed: a program installed for one person can't change a rule anyway.
// The networks are asked often, so that a network that turns public shuts the door soon. This part is quick.
// A computer without a way out of its network has no such route. Windows calls that an error; it is an answer: no router.
const NETWORKS = `$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$n = @(Get-NetConnectionProfile | ForEach-Object { @{ alias = [uri]::EscapeDataString($_.InterfaceAlias); category = [int]$_.NetworkCategory } })
$c = @([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | ForEach-Object { @{ name = [uri]::EscapeDataString($_.Name); description = [uri]::EscapeDataString($_.Description); type = [int]$_.NetworkInterfaceType } })
$g = $null
try {
  $e = $null
  $h = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue -ErrorVariable e)
  if (@($e | Where-Object { $_.CategoryInfo.Category -ne 'ObjectNotFound' }).Count -eq 0) {
    $g = @($h | ForEach-Object { $hop = $_; $m = Get-NetNeighbor -InterfaceIndex $hop.ifIndex -IPAddress $hop.NextHop -ErrorAction SilentlyContinue | Select-Object -First 1; @{ alias = [uri]::EscapeDataString($hop.InterfaceAlias); mac = [string]$m.LinkLayerAddress } })
  }
} catch { $g = $null }
$r = @(); $p = @{}; $w = $false
`;
// The firewall is the slow part, and it can fail by itself: a firm's policy or another security program may have switched it off.
const FIREWALL = `try {
  $f = New-Object -ComObject HNetCfg.FwPolicy2
  $r = @($f.Rules | Where-Object { $_.Direction -eq 1 -and $_.Enabled -and $_.ApplicationName -eq $env:OFFICE_PROGRAM_FILE } | ForEach-Object { @{ allow = [int]$_.Action; protocol = [int]$_.Protocol; profiles = [int]$_.Profiles } })
  foreach ($k in 1,2,4) { $p[[string]$k] = @{ on = [bool]$f.FirewallEnabled($k); blockAll = [bool]$f.BlockAllInboundTraffic($k) } }
  $w = $true
} catch { $r = @(); $p = @{}; $w = $false }
`;
const PRINT = 'ConvertTo-Json -Compress -Depth 4 @{ networks = $n; cards = $c; gateways = $g; rules = $r; profiles = $p; firewall = $w }';

/** A hardware address as six pairs of small letters and figures, or null when it is none or only zeros. */
export function hardwareAddress(text: string): string | null {
  const parts = text.trim().split(/[-:]/);
  if (parts.length !== 6 || !parts.every((part) => /^[0-9a-f]{1,2}$/i.test(part))) return null;
  const address = parts.map((part) => part.toLowerCase().padStart(2, '0')).join(':');
  return address === '00:00:00:00:00:00' ? null : address;
}

/** Reads what Windows printed. Null when it is not what was asked for. */
export function readWindowsAnswer(printed: string): WindowsAnswer | null {
  try {
    const { networks, cards, gateways, rules, profiles, firewall } = JSON.parse(printed) as Record<string, unknown>;
    const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]).filter((one): one is Record<string, unknown> => typeof one === 'object' && one !== null);
    const text = (value: unknown): string => { try { return decodeURIComponent(String(value ?? '')); } catch { return ''; } };
    if (typeof profiles !== 'object' || profiles === null) return null;
    return {
      networks: list(networks).map((one) => ({ alias: text(one['alias']), category: Number(one['category']) })),
      cards: list(cards).map((one) => ({ name: text(one['name']), description: text(one['description']), type: Number(one['type']) })),
      ...(gateways !== null && gateways !== undefined && { gateways: list(gateways).map((one) => ({ alias: text(one['alias']), mac: hardwareAddress(String(one['mac'] ?? '')) })) }),
      rules: list(rules).map((one) => ({ allow: Number(one['allow']), protocol: Number(one['protocol']), profiles: Number(one['profiles']) })),
      profiles: Object.fromEntries(Object.entries(profiles as Record<string, { on?: unknown; blockAll?: unknown } | null>).map(([kind, so]) => [kind, { on: so?.on === true, blockAll: so?.blockAll === true }])),
      // An answer from before this was told apart had asked the firewall.
      firewallRead: firewall !== false,
    };
  } catch {
    return null;
  }
}

export interface WindowsQuestion {
  /** Also the firewall, which takes some seconds. */
  readonly firewall?: boolean;
  /** Gives the question up, as when the program ends. */
  readonly signal?: AbortSignal;
  readonly programFile?: string;
}

/** The whole question, as the text that is handed to PowerShell. It holds no double quotes, so it arrives there as it is written here. */
export const windowsScript = (firewall: boolean): string => `${NETWORKS}${firewall ? FIREWALL : ''}${PRINT}`;

/**
 * Asks Windows. This takes a moment, so never in the way of a request. Null: Windows gave no answer that can be used.
 * The question is handed over as plain text that anybody can read in the list of running programs, not in a coded form.
 */
export function askWindows({ firewall = true, signal, programFile = process.execPath }: WindowsQuestion = {}): Promise<WindowsAnswer | null> {
  return new Promise((done) => {
    execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', windowsScript(firewall)],
      { windowsHide: true, timeout: 30_000, signal, env: { ...process.env, OFFICE_PROGRAM_FILE: programFile } },
      (error, stdout) => done(error ? null : readWindowsAnswer(String(stdout))));
  });
}

export type NetworkKind = 'public' | 'private' | 'domain';

/** What Windows calls the network of a card. Null: it has no entry for it, as for a card that only exists inside this computer, or for a network it is still finding out about. */
export function kindOf(answer: WindowsAnswer, card: string): NetworkKind | null {
  const found = answer.networks.find((one) => one.alias === card);
  return found === undefined ? null : found.category === 1 ? 'private' : found.category === 2 ? 'domain' : found.category === 0 ? 'public' : null;
}

/**
 * The addresses a door may be opened on, by what Windows says: only networks it calls private or the network of a firm.
 * The firewall's own question lets in "public and private networks" at once, so "private only" can't rest on what the
 * person presses there: the program itself keeps the door shut in public networks.
 */
export function allowedByWindows(addresses: readonly OwnAddress[], answer: WindowsAnswer | null): { readonly allowed: OwnAddress[]; readonly inPublic: OwnAddress[]; readonly unnamed: OwnAddress[] } {
  if (!answer) return { allowed: [], inPublic: [], unnamed: [] };
  const kinds = addresses.map((own) => ({ own, kind: kindOf(answer, own.name) }));
  return {
    allowed: kinds.filter(({ kind }) => kind === 'private' || kind === 'domain').map(({ own }) => own),
    inPublic: kinds.filter(({ kind }) => kind === 'public').map(({ own }) => own),
    unnamed: kinds.filter(({ kind }) => kind === null).map(({ own }) => own),
  };
}

export type Firewall = 'lets-in' | 'blocks' | 'not-asked' | 'lets-nobody-in' | 'unknown';

const ALL_PROFILES = 2_147_483_647;

/** What the Windows firewall does with a connection to this program that comes in from such a network. `unknown`: it could not be asked. */
export function firewallFor(answer: WindowsAnswer, kind: Exclude<NetworkKind, 'public'>): Firewall {
  if (answer.firewallRead === false) return 'unknown';
  const bit = kind === 'domain' ? 1 : 2;
  const profile = answer.profiles[String(bit)];
  if (!profile?.on) return 'lets-in';
  if (profile.blockAll) return 'lets-nobody-in';
  const rules = answer.rules.filter((rule) => (rule.profiles === ALL_PROFILES || (rule.profiles & bit) !== 0) && (rule.protocol === 6 || rule.protocol === 256));
  // A rule that blocks wins over every rule that lets in.
  if (rules.some((rule) => rule.allow === 0)) return 'blocks';
  return rules.some((rule) => rule.allow === 1) ? 'lets-in' : 'not-asked';
}

/** The sentences for the page of the team. The firewall names the program by its file: the part of Sales Suite that the others talk to. */
export const WINDOWS_WORDS = {
  public: 'Windows calls this network public, so Sales Suite keeps the door shut. If it is your own office network: Windows Settings, Network & internet, your connection, Private network. Then press Look Again.',
  blocks: 'The Windows firewall keeps the others out. Open Windows Security, Firewall & network protection, Allow an app through firewall, Change settings. Find Node.js JavaScript Runtime, tick Private only, and press OK. Windows asks for an administrator.',
  'not-asked': 'Windows hasn\'t been told yet whether others may reach Sales Suite. When it asks: if the question shows boxes, tick "Private networks" only, then press Allow. The question calls the program Node.js JavaScript Runtime.',
  'lets-nobody-in': 'The Windows firewall is set to let nobody in, also programs that are allowed. Change that in Windows Security, Firewall & network protection, Private network.',
  'no-answer': "Sales Suite couldn't ask Windows about this network, so the door stays shut. Press Look Again.",
  unnamed: 'Windows is still finding out which network this is, so the door stays shut for the moment. Press Look Again.',
} as const;

/** Said before a team is turned on, and until somebody has come through: what the computer's own firewall will ask, and what to answer. Null: this system asks nothing. */
export function firewallHint(platform: NodeJS.Platform = process.platform): string | null {
  if (platform === 'win32') return 'When the others are let in for the first time, Windows asks whether Sales Suite may be reached. It calls the program Node.js JavaScript Runtime: that is the part of Sales Suite the others talk to. If the question shows boxes, tick "Private networks" only, then press Allow. You need to be an administrator of this computer.';
  if (platform === 'darwin') return 'When the others are let in for the first time, the Mac may ask whether "node" may accept incoming network connections. That is the part of Sales Suite the others talk to: press Allow.';
  return null;
}
