import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { adminsIn, hasJoined, isMainComputer, joinAnswerIn, newerThan, NO_TEXT, onceIn, quitQuestion, readJoinText, runCommand, sentencesOf, staysAwake, textIn, versionNotice } from '../src/team-words.js'

const folder = mkdtempSync(path.join(tmpdir(), 'team-words-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** A text as the server writes it: the format, in lines, with a check sum that is not looked at here. */
const textWith = (inside: object) => `SalesSuiteTeam1/${Buffer.from(JSON.stringify(inside)).toString('base64').replace(/=+$/, '')}/0123abcd/end`.replace(/(.{72})/g, '$1\n')

describe('what the window program knows about a team', () => {
  it('takes a computer for the main computer only when its own server says the door is on', () => {
    expect(isMainComputer(null)).toBe(false)
    expect(isMainComputer({ ok: true, busy: false })).toBe(false)
    expect(isMainComputer({ ok: true, office: { on: false, keepAwake: true, others: 3 } })).toBe(false)
    expect(isMainComputer({ ok: true, office: { on: true, keepAwake: false, others: 0 } })).toBe(true)
    // The small door of a joined program never says it.
    expect(isMainComputer({ ok: true, joined: true, main: 'here', mainName: 'FRONT-DESK', mainVersion: '1.0.0' })).toBe(false)
  })

  it('keeps the computer awake for the others only when the admin wants it, and never on battery', () => {
    const on = { ok: true, office: { on: true, keepAwake: true, others: 0 } }
    expect(staysAwake(on, false)).toBe(true)
    expect(staysAwake(on, true)).toBe(false)
    expect(staysAwake({ ok: true, office: { on: true, keepAwake: false, others: 2 } }, false)).toBe(false)
    expect(staysAwake({ ok: true, office: { on: false, keepAwake: true, others: 0 } }, false)).toBe(false)
    expect(staysAwake(null, false)).toBe(false)
  })

  it('asks before the main computer quits, with other words when somebody is at work', () => {
    expect(quitQuestion({ ok: true, busy: false }, 'Sales Suite')).toBeNull()
    expect(quitQuestion({ ok: true, joined: true, main: 'here' }, 'Sales Suite')).toBeNull()
    expect(quitQuestion({ ok: true, office: { on: true, keepAwake: false, others: 2 } }, 'Sales Suite')).toEqual({ message: 'Others are working in Sales Suite on this computer', detail: 'If you quit, they have to wait.' })
    expect(quitQuestion({ ok: true, office: { on: true, keepAwake: false, others: 0 } }, 'Sales Suite')).toEqual({ message: 'This is the main computer of your team', detail: 'While Sales Suite is closed here, nobody else in your team can work in it.' })
  })

  it('compares versions by their numbers', () => {
    expect(newerThan('1.0.1', '1.0.0')).toBe(true)
    expect(newerThan('1.10.0', '1.9.9')).toBe(true)
    expect(newerThan('2.0.0', '1.99.99')).toBe(true)
    expect(newerThan('1.0.0', '1.0.0')).toBe(false)
    expect(newerThan('1.0.0', '1.0.1')).toBe(false)
    expect(newerThan('1.0.0-beta', '1.0.0')).toBe(false)
  })

  it('says once that the main computer runs a newer version, and nothing else about versions', () => {
    const joined = (mainVersion: string | null, main: 'here' | 'away' = 'here') => ({ ok: true, joined: true, main, mainName: 'FRONT-DESK', mainVersion })
    expect(versionNotice(joined('1.2.0'), '1.1.0', 'Sales Suite')).toEqual({ message: 'The main computer has a newer version of Sales Suite', detail: 'It runs version 1.2.0, this computer version 1.1.0. Install the newest version here too, so that both fit together.' })
    expect(versionNotice(joined('1.1.0'), '1.1.0', 'Sales Suite')).toBeNull()
    expect(versionNotice(joined('1.0.0'), '1.1.0', 'Sales Suite')).toBeNull()
    expect(versionNotice(joined(null), '1.1.0', 'Sales Suite')).toBeNull()
    expect(versionNotice(joined('9.0.0', 'away'), '1.1.0', 'Sales Suite')).toBeNull()
    expect(versionNotice(joined('<b>9.0.0</b>'), '1.1.0', 'Sales Suite')).toBeNull()
    expect(versionNotice({ ok: true, version: '9.0.0' }, '1.1.0', 'Sales Suite')).toBeNull()
  })

  it('reads the one line the server\'s command says about a text', () => {
    expect(joinAnswerIn({ code: 0, out: '{"ok":true,"name":"FRONT-DESK","once":"abc-DEF_123"}\n', err: '' })).toEqual({ ok: true, name: 'FRONT-DESK', once: 'abc-DEF_123' })
    expect(joinAnswerIn({ code: 0, out: '{"ok":true,"name":"FRONT-DESK","once":null}\n', err: '' })).toEqual({ ok: true, name: 'FRONT-DESK', once: null })
    // A token with signs that could change the address of a page is no token.
    expect(joinAnswerIn({ code: 0, out: '{"ok":true,"name":"X","once":"a b?c#d"}', err: '' })).toEqual({ ok: true, name: 'X', once: null })
    expect(joinAnswerIn({ code: 0, out: '{"ok":false,"message":"Part of this text is missing."}', err: '' })).toEqual({ ok: false, message: 'Part of this text is missing.' })
    for (const said of [{ code: 1, out: '{"ok":true,"name":"X","once":null}', err: '' }, { code: 0, out: '', err: 'boom' }, { code: 0, out: 'not json', err: '' }, { code: null, out: '', err: '' }, { code: 0, out: '{"ok":true}', err: '' }]) {
      expect(joinAnswerIn(said)).toEqual({ ok: false, message: 'The text could not be read on this computer. Start the program again, then try once more.' })
    }
  })

  it('runs a command with the text on its standard input, never in its command line', async () => {
    const script = path.join(folder, 'echo.mjs')
    writeFileSync(script, "let all = ''; process.stdin.on('data', (part) => { all += part }); process.stdin.on('end', () => { console.log(JSON.stringify({ words: process.argv.slice(2), all, secret: process.env.SECRET ?? null })); console.error('said aside'); process.exit(3) })")
    const said = await runCommand(process.execPath, [script, 'one', 'two'], { env: { ...process.env, SECRET: 'kept' }, input: 'the text' })
    expect(said.code).toBe(3)
    expect(JSON.parse(said.out)).toEqual({ words: ['one', 'two'], all: 'the text', secret: 'kept' })
    expect(said.err.trim()).toBe('said aside')
  })

  it('ends a command that takes too long, and says so when it can not be started', async () => {
    const script = path.join(folder, 'hang.mjs')
    writeFileSync(script, 'setInterval(() => {}, 1000)')
    const said = await runCommand(process.execPath, [script], { env: process.env, limit: 500 })
    expect(said.code).not.toBe(0)
    await expect(runCommand(path.join(folder, 'no-such-program'), [], { env: process.env })).rejects.toThrow()
  })

  it('asks the server\'s command about a text, and needs no command for an empty one', async () => {
    const server = path.join(folder, 'server.mjs'), joinedFile = path.join(folder, 'joined.json')
    // A stand-in for the server's command: it writes the file and answers like the real one.
    writeFileSync(server, "import { writeFileSync } from 'node:fs'; let all = ''; process.stdin.on('data', (part) => { all += part }); process.stdin.on('end', () => { const [word, file] = process.argv.slice(2); if (word !== 'join-text') process.exit(2); if (!all.includes('SalesSuiteTeam')) { console.log(JSON.stringify({ ok: false, message: 'Not ours.' })); return } writeFileSync(file, '{}'); console.log(JSON.stringify({ ok: true, name: 'FRONT-DESK', once: 'tok' })) })")
    const program = { node: process.execPath, server }
    expect(await readJoinText(program, joinedFile, '  \n ', process.env)).toEqual({ ok: false, message: NO_TEXT })
    expect(hasJoined(joinedFile)).toBe(false)
    expect(await readJoinText(program, joinedFile, 'hello', process.env)).toEqual({ ok: false, message: 'Not ours.' })
    expect(hasJoined(joinedFile)).toBe(false)
    expect(await readJoinText(program, joinedFile, 'x'.repeat(60_000), process.env)).toEqual({ ok: false, message: "This isn't a text for joining a team. Ask the admin of your team for it." })
    expect(await readJoinText(program, joinedFile, 'SalesSuiteTeam1/abc/0123abcd/end', process.env)).toEqual({ ok: true, name: 'FRONT-DESK', once: 'tok' })
    expect(hasJoined(joinedFile)).toBe(true)
    expect(readFileSync(joinedFile, 'utf8')).toBe('{}')
    expect(await readJoinText({ node: path.join(folder, 'no-such-program'), server }, joinedFile, 'SalesSuiteTeam1/abc/0123abcd/end', process.env)).toEqual({ ok: false, message: 'The text could not be read on this computer. Start the program again, then try once more.' })
  })

  it('finds the one-time token and the text in what the reset command prints', () => {
    const text = textWith({ v: 1, id: 'team-id-0123456789', cert: 'x'.repeat(400), at: ['192.168.1.20'], name: 'FRONT-DESK', port: 4621, program: '1.0.0', once: 'one-time_token.123' })
    const said = `The sign-in of ada is reset. They are signed out everywhere, and their old password, authenticator and recovery codes are worth nothing.\nThis invitation lets them choose a new password and set up a new authenticator. It works once, until 2026-12-29 10:00 UTC:\n\n${text}\n`
    expect(text.split('\n').length).toBeGreaterThan(3)
    expect(onceIn(said)).toBe('one-time_token.123')
    expect(textIn(said)).toBe(text)
    expect(onceIn(textWith({ v: 1, id: 'team-id-0123456789' }))).toBeNull()
    expect(onceIn(textWith({ once: 'a b' }))).toBeNull()
    expect(onceIn('no text here')).toBeNull()
    expect(textIn('no text here')).toBeNull()
    expect(onceIn('SalesSuiteTeam1/!!!!/0123abcd/end')).toBeNull()
    expect(sentencesOf(said.split('SalesSuiteTeam')[0]!).split('\n')[0]).toBe('The sign-in of ada is reset. They are signed out everywhere, and their old password, authenticator and recovery codes are worth nothing.')
  })

  it('reads the list of admins when the command has to be told which one', () => {
    const said = 'Name the admin whose sign-in is to be reset: reset-admin <sign-in name>\n  ada  (Ada Example)\n  grace.h  (Grace Example (Sales))\n'
    expect(adminsIn(said)).toEqual([{ login: 'ada', name: 'Ada Example' }, { login: 'grace.h', name: 'Grace Example (Sales)' }])
    expect(adminsIn('This program has no team, so there is no admin whose sign-in could be reset.\n')).toEqual([])
    expect(sentencesOf(said)).toBe('Name the admin whose sign-in is to be reset: reset-admin <sign-in name>')
    expect(sentencesOf('The command could not be done, because of an error inside the program. Nothing was changed. For whoever helps: {"message":"x"}\n')).toBe('The command could not be done, because of an error inside the program. Nothing was changed.')
  })
})
