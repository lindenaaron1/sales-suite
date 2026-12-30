// Makes out/main.mjs, the window program in one file, with out/preload.cjs for its pages, and checks the notices of the packages inside it.
//   node build/bundle.mjs            builds, and stops if licences/"Window program packages.txt" is out of date
//   node build/bundle.mjs --notices  builds and writes that file anew
import { build } from 'esbuild'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const noticeFile = path.join(root, 'licences', 'Window program packages.txt')

/** The packages whose code is inside the bundle, with their licence texts. */
export function noticesOf(metafile) {
  const names = new Set()
  for (const input of Object.keys(metafile.inputs)) {
    const found = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input.replaceAll('\\', '/'))
    if (found) names.add(found[1])
  }
  const parts = [...names].sort().map((name) => {
    const folder = path.join(root, 'node_modules', name)
    const { version, license } = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'))
    const file = readdirSync(folder).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f))
    if (!file) throw new Error(`The package ${name} has no licence file`)
    return `${name} ${version} (${license})\n\n${readFileSync(path.join(folder, file), 'utf8').replaceAll('\r\n', '\n').trim()}\n`
  })
  return `Packages inside the window program (out/main.mjs), each with its licence.\n\n${'-'.repeat(80)}\n${parts.join(`\n${'-'.repeat(80)}\n`)}`
}

/** Builds the window program and gives the notices its packages need. `write: false` only finds out the notices. */
export async function bundle({ write = true } = {}) {
  const result = await build({
    entryPoints: [path.join(root, 'src/main.ts')], outfile: path.join(root, 'out/main.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node24', external: ['electron'], metafile: true, write,
    banner: { js: "import { createRequire as makeRequire } from 'node:module'; const require = makeRequire(import.meta.url);" },
  })
  // What a page of the main window may ask the window program for. It runs in the page's sandbox, which loads this kind of file only.
  await build({ entryPoints: [path.join(root, 'src/preload.cts')], outfile: path.join(root, 'out/preload.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], write })
  return noticesOf(result.metafile)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const notices = await bundle()
  if (process.argv.includes('--notices')) writeFileSync(noticeFile, notices)
  else if (!existsSync(noticeFile) || readFileSync(noticeFile, 'utf8').replaceAll('\r\n', '\n') !== notices) {
    console.error('The packages inside the window program changed. Run `node build/bundle.mjs --notices` and commit licences/"Window program packages.txt".')
    process.exit(1)
  }
}
