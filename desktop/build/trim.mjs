// Leaves of PostgreSQL only what this program uses, and proves that nothing it asks for is missing.
import { lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { importsOf, kindOf, slices } from './imports.mjs'

/**
 * The parts of PostgreSQL that can be loaded into it (lib): its own language, its text search, the conversions between
 * encodings, and the extensions the programs really create. Another extension a later version needs is added here.
 */
export const KEPT_MODULES = /^(plpgsql|dict_snowball|libpqwalreceiver|pgoutput|pg_trgm|cyrillic_and_mic|euc2004_sjis2004|euc_[a-z]+_and_[a-z0-9]+|latin2_and_win1250|latin_and_mic|utf8_and_[a-z0-9_]+)$/
/** The files in share/extension that belong to the kept extensions. */
export const KEPT_EXTENSIONS = /^(plpgsql|pg_trgm)(--|\.control$)/
/** Parts of Windows itself. */
const OF_WINDOWS = /^(kernel32|advapi32|user32|gdi32|shell32|ole32|oleaut32|ws2_32|wsock32|mswsock|secur32|crypt32|bcrypt|wldap32|iphlpapi|netapi32|userenv|version|shlwapi|psapi|dbghelp|ntdll|rpcrt4|winmm)\.dll$|^api-ms-win-[a-z0-9-]+\.dll$|^ucrtbase\.dll$/i
/** Parts of macOS itself. */
const OF_MAC = /^(\/usr\/lib\/|\/System\/Library\/)/

/** Which licence text covers a library file. A library without an entry stops the build: nothing is shipped without its notice. */
export const NOTICES = [
  [/^(postgres|initdb|pg_ctl)(\.exe)?$|^libpq\./, 'PostgreSQL.txt'],
  [/^(icu(dt|in|uc)\d+\.dll|libicu(data|i18n|uc)\.[\d.]*dylib)$/, 'ICU.txt'],
  [/^(libcrypto|libssl)[-.]/, 'OpenSSL.txt'],
  [/^libxml2\./, 'libxml2.txt'],
  [/^(zlib1\.dll|libz\.[\d.]*dylib)$/, 'zlib.txt'],
  [/^liblz4\./, 'LZ4.txt'],
  [/^libzstd\./, 'Zstandard.txt'],
  [/^(libiconv|libintl)[-.]/, 'libiconv and gettext (LGPL 2.1).txt'],
  [/^(libgssapi_krb5|libkrb5|libk5crypto|libkrb5support|libcom_err)\./, 'MIT Kerberos.txt'],
  [/^(vcruntime140(_1)?|msvcp140)\.dll$/, 'Microsoft Visual C++ runtime.txt'],
]
export const noticeFor = (name) => NOTICES.find(([pattern]) => pattern.test(name))?.[1] ?? null

const filesIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() || e.isSymbolicLink()).map((e) => path.join(e.parentPath, e.name))
const base = (file) => path.basename(file).replace(/\.(dll|dylib|exe)$/i, '')

/** Mac files that hold the program for both kinds of processor keep only the one of this installer. */
export function thin(database, cpu) {
  let saved = 0
  for (const file of filesIn(database)) {
    if (lstatSync(file).isSymbolicLink() || kindOf(file) !== 'fat') continue
    const bytes = readFileSync(file)
    const part = slices(bytes).find((slice) => slice.cpu === cpu)
    if (!part) throw new Error(`${file} has no part for ${cpu}`)
    writeFileSync(file, bytes.subarray(part.offset, part.offset + part.size))
    saved += bytes.length - part.size
  }
  return saved
}

/**
 * Deletes the loadable parts and extensions that are not kept, and then every library that nothing left asks for.
 * Gives the names of the library files that stay, and throws when something that stays asks for a file that is not there.
 */
export function trim(database, windows) {
  const programs = path.join(database, 'bin')
  const modules = windows ? path.join(database, 'lib') : path.join(database, 'lib', 'postgresql')
  const shared = windows ? programs : path.join(database, 'lib')
  for (const file of filesIn(modules)) if (!KEPT_MODULES.test(base(file))) rmSync(file)
  for (const folder of ['share/extension', 'share/postgresql/extension']) {
    try { for (const file of filesIn(path.join(database, folder))) if (!KEPT_EXTENSIONS.test(path.basename(file))) rmSync(file) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }

  // Follow what the three programs and the kept parts ask for.
  const there = new Map(filesIn(shared).filter((f) => path.dirname(f) === shared).map((f) => [path.basename(f).toLowerCase(), f]))
  const needed = new Set(), missing = []
  const visit = (file) => {
    for (const asked of importsOf(file)) {
      if (windows ? OF_WINDOWS.test(asked) : OF_MAC.test(asked)) continue
      const name = windows ? asked : /^@(rpath|loader_path|executable_path)\/(?:\.\.\/lib\/)?([^/]+)$/.exec(asked)?.[2]
      const found = name && there.get(name.toLowerCase())
      if (!found) { missing.push(`${path.relative(database, file)} asks for ${asked}`); continue }
      if (!needed.has(found)) { needed.add(found); visit(found) }
    }
  }
  const roots = [...filesIn(programs).filter((f) => /^(postgres|initdb|pg_ctl)(\.exe)?$/.test(path.basename(f))), ...filesIn(modules)]
  if (roots.length < 4) throw new Error('PostgreSQL\'s programs were not found')
  for (const file of roots) { needed.add(file); visit(file) }
  if (missing.length) throw new Error(`PostgreSQL would miss files:\n${missing.join('\n')}`)
  for (const file of there.values()) if (!needed.has(file)) rmSync(file)
  // The loadable parts are PostgreSQL's own. Every other file needs an entry in NOTICES.
  const others = [...needed].filter((file) => path.dirname(file) !== modules).map((file) => path.basename(file))
  const bare = others.filter((name) => !noticeFor(name))
  if (bare.length) throw new Error(`No licence notice is known for: ${bare.join(', ')}`)
  return others
}
