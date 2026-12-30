import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { closeSync, mkdirSync, openSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'

/** A big log file is put aside, so logs never fill the disk. Only one older file is kept. */
export function trimLog(file: string, limit = 5_000_000): void {
  try {
    if (statSync(file).size <= limit) return
    rmSync(`${file}.old`, { force: true })
    renameSync(file, `${file}.old`)
  } catch { /* there is no log yet, or it is in use: go on writing to it */ }
}

/** Opens a log file for adding to it. */
export function openLog(file: string, limit = 5_000_000): number {
  mkdirSync(path.dirname(file), { recursive: true })
  trimLog(file, limit)
  return openSync(file, 'a')
}

/**
 * Runs a program to its end and gives its exit code. Its output goes into a log file and never into a pipe:
 * the database it starts keeps the output open, and a pipe would never end.
 */
export function run(program: string, args: string[], log: string, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  return new Promise((resolve, reject) => {
    const out = openLog(log)
    let child: ChildProcess
    try { child = spawn(program, args, { stdio: ['ignore', out, out], windowsHide: true, env }) } catch (error) { closeSync(out); throw error }
    child.once('error', (error) => { closeSync(out); reject(error) })
    child.once('exit', (code) => { closeSync(out); resolve(code ?? -1) })
  })
}

/** The same, but the caller waits here until it has ended: for the last moments before the computer switches off. */
export function runNow(program: string, args: string[], log: string, env: NodeJS.ProcessEnv, timeout: number): number {
  let out: number | null = null
  try {
    out = openLog(log)
    return spawnSync(program, args, { stdio: ['ignore', out, out], windowsHide: true, env, timeout }).status ?? -1
  } catch {
    return -1
  } finally {
    if (out !== null) closeSync(out)
  }
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
