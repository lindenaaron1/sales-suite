// Puts together everything the installer brings along, in desktop/resources:
// Node.js, PostgreSQL, the built program (run `npm run build` in the main folder first), licences and the logo.
//   node build/prepare.mjs [win32-x64|darwin-arm64|darwin-x64]
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { node, postgres, runtime } from './sources.mjs'
import { noticeFor, thin, trim } from './trim.mjs'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const main = path.dirname(root)
const target = process.argv[2] ?? `${process.platform}-${process.arch}`
const windows = target.startsWith('win32')
if (!node.files[target]) throw new Error(`There is no installer for ${target}`)

const cache = path.join(root, 'cache')
const out = path.join(root, 'resources')
mkdirSync(cache, { recursive: true })
rmSync(out, { recursive: true, force: true })

async function download(url, name, algorithm, expected) {
  const file = path.join(cache, name)
  const right = () => createHash(algorithm).update(readFileSync(file)).digest(algorithm === 'sha512' ? 'base64' : 'hex') === expected
  if (existsSync(file) && right()) return file
  console.log(`Downloading ${url}`)
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`)
  writeFileSync(file, Buffer.from(await answer.arrayBuffer()))
  if (!right()) { rmSync(file); throw new Error(`${name} does not have the expected checksum`) }
  return file
}

/** The system's own tar reads .zip, .whl and .tgz on Windows and Mac. */
function unpack(file) {
  const into = `${file}-files`
  rmSync(into, { recursive: true, force: true })
  mkdirSync(into)
  execFileSync(process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', file, '-C', into], { stdio: 'inherit' })
  return into
}

const filesIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name))

// Node.js
const nodeFiles = unpack(await download(`https://nodejs.org/dist/v${node.version}/${node.files[target].name}`, node.files[target].name, 'sha256', node.files[target].sha256))
const nodeFolder = path.join(nodeFiles, readdirSync(nodeFiles)[0])
mkdirSync(path.join(out, 'runtime/node'), { recursive: true })
cpSync(path.join(nodeFolder, windows ? 'node.exe' : 'bin/node'), path.join(out, 'runtime/node', windows ? 'node.exe' : 'node'))
if (!windows) chmodSync(path.join(out, 'runtime/node/node'), 0o755)

// PostgreSQL
const { name: packageName, integrity } = postgres.packages[target]
const short = packageName.split('/')[1]
const packageFolder = path.join(unpack(await download(`https://registry.npmjs.org/${packageName}/-/${short}-${postgres.version}.tgz`, `${short}-${postgres.version}.tgz`, 'sha512', integrity.replace('sha512-', ''))), 'package')
if (!windows) execFileSync(process.execPath, [path.join(packageFolder, 'scripts/hydrate-symlinks.js')], { stdio: 'inherit' })
const database = path.join(out, 'runtime/postgres')
cpSync(path.join(packageFolder, 'native'), database, { recursive: true, verbatimSymlinks: true })
// Files for compiling, and translations of messages nobody sees.
for (const file of filesIn(database)) if (/\.(lib|a)$/.test(file) || path.basename(file) === 'pg-symlinks.json') rmSync(file)
for (const folder of ['share/locale', 'share/postgresql/locale']) rmSync(path.join(database, folder), { recursive: true, force: true })
if (windows) {
  const files = filesIn(unpack(await download(runtime.url, path.basename(runtime.url), 'sha256', runtime.sha256)))
  for (const name of runtime.files) cpSync(files.find((f) => path.basename(f) === name), path.join(database, 'bin', name))
} else {
  const saved = thin(database, target.split('-')[1])
  console.log(`Only the part for ${target.split('-')[1]} is kept: ${Math.round(saved / 1e6)} MB less`)
}
// Only what the program uses stays: the three programs, the parts they load, and the libraries those ask for.
const libraries = trim(database, windows)
console.log(`PostgreSQL with ${libraries.length} programs and libraries: ${libraries.sort().join(' ')}`)
if (!windows) {
  for (const file of filesIn(path.join(database, 'bin'))) chmodSync(file, 0o755)
  // npm packages can't hold links, so each library is there up to three times. Links save about 150 MB.
  const seen = new Map()
  for (const file of filesIn(path.join(database, 'lib')).sort((a, b) => a.length - b.length || a.localeCompare(b)).reverse()) {
    if (path.dirname(file) !== path.join(database, 'lib') || lstatSync(file).isSymbolicLink()) continue
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex')
    if (!seen.has(hash)) { seen.set(hash, file); chmodSync(file, 0o755); continue }
    rmSync(file)
    symlinkSync(path.basename(seen.get(hash)), file)
  }
}

// The program itself
if (!existsSync(path.join(main, 'dist/server/server.mjs')) || !existsSync(path.join(main, 'dist/web/index.html'))) throw new Error('Run `npm run build` in the main folder first')
cpSync(path.join(main, 'dist'), path.join(out, 'program'), { recursive: true })

// Licences: of the libraries that are really inside, and of everything else the installer brings along
const licences = path.join(out, 'licences')
mkdirSync(licences, { recursive: true })
const notices = new Set(['Read me.txt', 'PostgreSQL.txt', 'Snowball.txt', 'Window program packages.txt', ...(windows ? ['Installer (NSIS and its plug-ins).txt'] : []), ...libraries.map(noticeFor)])
for (const name of notices) cpSync(path.join(root, 'licences', name), path.join(licences, name))
cpSync(path.join(nodeFolder, 'LICENSE'), path.join(licences, 'Node.js.txt'))
cpSync(path.join(packageFolder, 'LICENSE.md'), path.join(licences, 'PostgreSQL packages for npm.txt'))
for (const [from, to] of [['LICENSE', 'This program.txt'], ['THIRD_PARTY_NOTICES.md', 'Third-party notices.txt']]) if (existsSync(path.join(main, from))) cpSync(path.join(main, from), path.join(licences, to))
execFileSync(process.execPath, [path.join(root, 'node_modules/electron/install.js')], { stdio: 'inherit' })
const electron = path.join(root, 'node_modules/electron/dist')
for (const [from, to] of [['LICENSE', 'Electron.txt'], ['LICENSES.chromium.html', 'Chromium.html']]) cpSync(path.join(electron, from), path.join(licences, to))

// The logo as a picture: 1024 for the installer's icons, 256 for windows
const logo = readFileSync(path.join(main, 'web/public/logo.svg'))
await sharp(logo, { density: 1200 }).resize(1024, 1024, { fit: 'contain', background: '#00000000' }).png().toFile(path.join(root, 'cache/icon.png'))
await sharp(logo, { density: 600 }).resize(256, 256, { fit: 'contain', background: '#00000000' }).png().toFile(path.join(out, 'logo.png'))
renameSync(path.join(root, 'cache/icon.png'), path.join(root, 'build/icon.png'))
console.log(`Ready: ${path.relative(main, out)} for ${target}`)
