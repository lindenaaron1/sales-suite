// What the window program knows about a team in one office, as far as it needs no window: what the server tells it,
// the commands of the server it runs, and the sentences. Kept apart from the windows so that it can be tested alone.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { Health } from './server.js'

/** What `/api/health` adds for a team. */
export interface TeamHealth extends Health {
  /** From the program's own server, and only to its own window program: the door for the other computers of the office. */
  office?: { on?: boolean; keepAwake?: boolean; others?: number }
  /** From the small door of a program that joined a team. */
  joined?: boolean
  main?: 'here' | 'away'
  mainName?: string
  mainVersion?: string | null
}

/** This computer holds the data of a team, and the others can come in. */
export const isMainComputer = (health: TeamHealth | null): boolean => health?.office?.on === true

/** Must the computer stay awake for the others? Never on battery: an empty laptop helps nobody. */
export const staysAwake = (health: TeamHealth | null, onBattery: boolean): boolean => isMainComputer(health) && health?.office?.keepAwake === true && !onBattery

/** Asked before the main computer's program quits. */
export function quitQuestion(health: TeamHealth | null, title: string): { message: string; detail: string } | null {
  if (!isMainComputer(health)) return null
  const others = health?.office?.others ?? 0
  return others > 0
    ? { message: `Others are working in ${title} on this computer`, detail: 'If you quit, they have to wait.' }
    : { message: `This is the main computer of your team`, detail: `While ${title} is closed here, nobody else in your team can work in it.` }
}

const numbers = (version: string): number[] => version.split(/[.+-]/).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0)
/** Is the first version newer than the second? Only by the three numbers. */
export function newerThan(a: string, b: string): boolean {
  const [one, two] = [numbers(a), numbers(b)]
  for (let i = 0; i < 3; i++) if ((one[i] ?? 0) !== (two[i] ?? 0)) return (one[i] ?? 0) > (two[i] ?? 0)
  return false
}

/** Said once when the main computer runs a newer version than this computer. Null: nothing to say. */
export function versionNotice(health: TeamHealth | null, own: string, title: string): { message: string; detail: string } | null {
  const theirs = health?.joined === true && health.main === 'here' ? health.mainVersion : null
  if (typeof theirs !== 'string' || !/^\d+\.\d+\.\d+/.test(theirs) || !newerThan(theirs, own)) return null
  return {
    message: `The main computer has a newer version of ${title}`,
    detail: `It runs version ${theirs.slice(0, 20)}, this computer version ${own}. Install the newest version here too, so that both fit together.`,
  }
}

export interface Said { code: number | null; out: string; err: string }

/**
 * Runs one command of the program's server as a program of its own, and gives what it said. A text that nobody else
 * may see goes in through standard input, never through the command line, where every program on the computer could read it.
 */
export function runCommand(node: string, words: readonly string[], { env, cwd, input = '', limit = 60_000 }: { env: NodeJS.ProcessEnv; cwd?: string; input?: string; limit?: number }): Promise<Said> {
  return new Promise((resolve, reject) => {
    const child = spawn(node, [...words], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let out = '', err = ''
    const late = setTimeout(() => child.kill('SIGKILL'), limit)
    child.stdout.setEncoding('utf8').on('data', (text: string) => { out = (out + text).slice(-100_000) })
    child.stderr.setEncoding('utf8').on('data', (text: string) => { err = (err + text).slice(-100_000) })
    child.once('error', (error) => { clearTimeout(late); reject(error) })
    child.once('close', (code) => { clearTimeout(late); resolve({ code, out, err }) })
    // A command that ends before it has read everything closes its end: that is its answer, not a fault here.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

export type JoinAnswer = { ok: true; name: string; once: string | null } | { ok: false; message: string }

export const NO_TEXT = 'There is no text to read. Mark the whole text that your admin sent you, copy it, then try again.'
const NOT_READ = 'The text could not be read on this computer. Start the program again, then try once more.'

/** What the server's command said about a text for "Join a team": its one line of JSON, or a sentence of our own. */
export function joinAnswerIn({ code, out }: Said): JoinAnswer {
  if (code !== 0) return { ok: false, message: NOT_READ }
  try {
    const answer = JSON.parse(out.trim().split(/\r?\n/).at(-1) ?? '') as { ok?: unknown; name?: unknown; once?: unknown; message?: unknown }
    if (answer.ok === true && typeof answer.name === 'string') return { ok: true, name: answer.name.slice(0, 200), once: typeof answer.once === 'string' && /^[\w.~+/=-]{1,200}$/.test(answer.once) ? answer.once : null }
    if (answer.ok === false && typeof answer.message === 'string') return { ok: false, message: answer.message.slice(0, 600) }
  } catch { /* said below */ }
  return { ok: false, message: NOT_READ }
}

/**
 * Has the server's own command read a text for "Join a team" and write down, in `joinedFile`, which main computer this
 * program belongs to. The window program doesn't read the text itself: one set of rules for it is enough.
 * With `look` nothing is written down: the command only says which main computer the text names.
 */
export async function readJoinText(program: { node: string; server: string }, joinedFile: string, text: string, env: NodeJS.ProcessEnv, look = false): Promise<JoinAnswer> {
  if (text.trim() === '') return { ok: false, message: NO_TEXT }
  if (text.length > 50_000) return { ok: false, message: "This isn't a text for joining a team. Ask the admin of your team for it." }
  try {
    return joinAnswerIn(await runCommand(program.node, [program.server, 'join-text', joinedFile, ...(look ? ['--look'] : [])], { env, input: text, limit: 30_000 }))
  } catch {
    return { ok: false, message: NOT_READ }
  }
}

/** Has this program joined a team? Then it has no data of its own in use: everything is on the team's main computer. */
export const hasJoined = (joinedFile: string): boolean => existsSync(joinedFile)

/** The name of a main computer as a question shows it: one line, without signs that could pass for the end of the name. */
export const shownName = (name: string): string => name.replace(/[^\x20-\x7e\u00a0-\uffff]|"/g, '').trim().slice(0, 80) || '(no name)'

/** Said before the window closes for joining and leaving. */
export const TYPED_IS_LOST = 'What you typed and did not save yet is lost: the window closes and opens again.'

/**
 * The one-time token inside a text for joining, as the command that resets an admin's sign-in prints it. The admin sits at the
 * main computer itself, which can't join its own team: there the token opens the page for a new password directly.
 */
export function onceIn(said: string): string | null {
  const found = /SalesSuiteTeam\d+\/([A-Za-z0-9+/\s>]+)\/[0-9a-f]{8}\/end/.exec(said)
  if (!found) return null
  try {
    const { once } = JSON.parse(Buffer.from(found[1]!.replace(/[^A-Za-z0-9+/]/g, ''), 'base64').toString('utf8')) as { once?: unknown }
    return typeof once === 'string' && /^[\w.~+/=-]{1,200}$/.test(once) ? once : null
  } catch {
    return null
  }
}

/** The text for joining inside what a command printed, as it stands there. */
export const textIn = (said: string): string | null => /SalesSuiteTeam\d+\/[A-Za-z0-9+/\s]+\/[0-9a-f]{8}\/end/.exec(said)?.[0] ?? null

/** The admins that the reset command lists when it has to be told which one: their sign-in names, with their names. */
export function adminsIn(said: string): { login: string; name: string }[] {
  const all: { login: string; name: string }[] = []
  for (const line of said.split(/\r?\n/)) {
    const found = /^ {2}(\S{1,100}) {2}\((.{0,200})\)\s*$/.exec(line)
    if (found) all.push({ login: found[1]!, name: found[2]! })
  }
  return all
}

/** The sentences of a command for the person: its own words, without the part for whoever helps and without empty lines. */
export const sentencesOf = (said: string): string => said.split(/\r?\n/).map((line) => line.split(' For whoever helps:')[0]!.trimEnd()).filter((line) => line.trim() !== '' && !/^ {2}\S/.test(line)).join('\n').slice(0, 1500)
