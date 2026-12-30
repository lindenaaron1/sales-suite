// Fetches the source code of the libraries under the GNU Lesser General Public License, which goes into every release.
//   node build/library-sources.mjs <folder>           fetches it
//   node build/library-sources.mjs <folder> --table   writes the rows of the release's table, and fails when a file is missing
// A file is kept only when its checksum is the stored one, or when Git finds exactly the stored commit. It needs Git and no packages.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { librarySources } from './sources.mjs'

const [folder, table] = process.argv.slice(2)
if (!folder) { console.error('Usage: node build/library-sources.mjs <folder> [--table]'); process.exit(2) }
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const { electron } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).devDependencies
if (librarySources.some(({ name }) => name.includes('-electron-') && !name.includes(`-electron-${electron}-`))) {
  console.error(`The source code of FFmpeg in sources.mjs is that of another version than Electron ${electron}. Look up the right one.`)
  process.exit(1)
}

if (table) {
  for (const { name, usedIn } of librarySources) console.log(`| ${name} | ${usedIn} | \`${sha256(readFileSync(path.join(folder, name)))}\` |`)
  process.exit()
}

async function fetchFile(url, expected, file) {
  const answer = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!answer.ok) throw new Error(`answered ${answer.status}`)
  const bytes = Buffer.from(await answer.arrayBuffer()), found = sha256(bytes)
  if (found !== expected) throw new Error(`has the checksum ${found}, not ${expected}`)
  writeFileSync(file, bytes)
}

/** Only this one state, packed by Git itself. Git compares what it gets with the number of the commit. */
function fetchCommit({ name, git: from, commit, only }, file) {
  const place = mkdtempSync(path.join(path.resolve(folder), 'git-'))
  const git = (...parts) => execFileSync('git', ['-C', place, '-c', 'core.autocrlf=false', ...parts], { stdio: ['ignore', 'inherit', 'inherit'], timeout: 600_000 })
  try {
    git('init', '--quiet')
    git('remote', 'add', 'origin', from)
    git('fetch', '--quiet', '--depth', '1', ...(only ? ['--filter=blob:none'] : []), 'origin', commit)
    git('archive', '--format=tar.gz', `--prefix=${name.replace(/\.tar\.gz$/, '')}/`, '-o', path.join(place, 'packed.tar.gz'), commit, ...(only ? [only] : []))
    renameSync(path.join(place, 'packed.tar.gz'), file)
  } finally {
    rmSync(place, { recursive: true, force: true, maxRetries: 5 })
  }
}

mkdirSync(folder, { recursive: true })
for (const source of librarySources) {
  const file = path.join(folder, source.name)
  if (source.sha256 && existsSync(file) && sha256(readFileSync(file)) === source.sha256) { console.log(`${file}: there already`); continue }
  let done = false
  for (let round = 1; round <= 3 && !done; round++) {
    for (const from of source.from ?? [source.git]) {
      try {
        if (source.git) fetchCommit(source, file)
        else await fetchFile(from, source.sha256, file)
        console.log(`${file}: from ${from}`)
        done = true
        break
      } catch (error) { console.log(`${from} ${error.message}`) }
    }
    if (!done && round < 3) await new Promise((resolve) => setTimeout(resolve, round * 15_000))
  }
  if (!done) { console.error(`${source.name} could not be fetched. Without it no release is made; start this job again later.`); process.exit(1) }
}
