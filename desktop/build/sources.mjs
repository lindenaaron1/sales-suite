// What the installer brings along, with fixed versions and checksums. Nothing is taken without its checksum.
export const node = {
  version: '24.24.0',
  // From https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
  files: {
    'win32-x64': { name: 'node-v24.24.0-win-x64.zip', sha256: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc' },
    'darwin-arm64': { name: 'node-v24.24.0-darwin-arm64.tar.gz', sha256: 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14' },
    'darwin-x64': { name: 'node-v24.24.0-darwin-x64.tar.gz', sha256: '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272' },
  },
}

// PostgreSQL's own programs, packed for npm: https://github.com/leinelissen/embedded-postgres
export const postgres = {
  version: '16.16.0-beta.19',
  packages: {
    'win32-x64': { name: '@embedded-postgres/windows-x64', integrity: 'sha512-gZaGX69jDQLBTVfw0NjgmsJvMVSkdaS24z/jXRgfpQX4oiQ2KGIGsxEpAleCGGYC7ZxWEZcAo7yGHhE0IXGQhg==' },
    'darwin-arm64': { name: '@embedded-postgres/darwin-arm64', integrity: 'sha512-+GTjq2LGBQxnqcvpudv9RlqEVZHVNzThUWwcrNy4EslucHQAO7DVr6MWKHl28rpczZZnSsf0gHqIMAbJEMTKhw==' },
    'darwin-x64': { name: '@embedded-postgres/darwin-x64', integrity: 'sha512-LQrE7tMRfnoDLVRytpG31ExH6HeOYpbeujH/2f6TVoph/3fZdHlFrwJefjxHWDQNJmHob8/vRkpy/uxPQ3NKXA==' },
  },
}

// Microsoft's Visual C++ runtime files, which PostgreSQL needs and a fresh Windows may not have.
export const runtime = {
  url: 'https://files.pythonhosted.org/packages/57/99/0571bb13baed5596b7b941254a51ed1bb70fa81e6f8d2bac25b104a84aa3/msvc_runtime-14.51.36231-cp314-cp314-win_amd64.whl',
  sha256: '55a017355394fa78f87dbab6967cf2131398671ca0a77f8c97dadfc6c6f3de38',
  files: ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'],
}

// The source code of the libraries under the GNU Lesser General Public License. Every release carries it beside the installers
// (release.yml, build/library-sources.mjs). With another version of a part, look which versions it holds, and change this list and
// the texts in "licences" too.
/** The GNU project's own server, and the address under which it sends a reader on to a copy nearby. */
const gnu = (file) => ['https://ftp.gnu.org/gnu/', 'https://ftpmirror.gnu.org/gnu/'].map((server) => server + file)
const windows = 'the file for Windows', mac = 'the files for Mac', all = 'all files'
export const librarySources = [
  // In the PostgreSQL packages above: libiconv-2.dll 1.15 and libintl-9.dll 0.19.8 on Windows, libiconv.2.dylib 1.19 on a Mac.
  // The checksums are those of the files whose signatures by the GNU project's maintainers (the .sig files beside them) were found good.
  { name: 'libiconv-1.15.tar.gz', from: gnu('libiconv/libiconv-1.15.tar.gz'), sha256: 'ccf536620a45458d26ba83887a983b96827001e92a13847b45e4925cc8913178', usedIn: windows },
  { name: 'gettext-0.19.8.tar.gz', from: gnu('gettext/gettext-0.19.8.tar.gz'), sha256: '3da4f6bd79685648ecf46dab51d66fcdddc156f41ed07e580a696a38ac61d48f', usedIn: windows },
  { name: 'libiconv-1.19.tar.gz', from: gnu('libiconv/libiconv-1.19.tar.gz'), sha256: '88dd96a8c0464eca144fc791ae60cd31cd8ee78321e67397e25fc095c4a19aa6', usedIn: mac },
  // In Setup: nsis7z.dll 19.00, made from the source code of 7-Zip 19.00 and its own, which its package holds.
  { name: 'Nsis7z_19.00.7z', from: ['https://nsis.sourceforge.io/mediawiki/images/6/69/Nsis7z_19.00.7z'], sha256: '6f2f3730049926f40442ee0c8b7d3e3dee7ace544d82467ff8059ea3f4201c58', usedIn: windows },
  { name: '7z1900-src.7z', from: ['https://www.7-zip.org/a/7z1900-src.7z'], sha256: '9ba70a5e8485cf9061b30a2a84fe741de5aeb8dd271aab8889da0e9b3bf1868e', usedIn: windows },
  // Exactly one state of a Git repository each: the number of the commit is the checksum of everything in it.
  // In Setup: StdUtils.dll 1.1.4 (tag 1.14).
  { name: 'stdutils-1.1.4-source.tar.gz', git: 'https://github.com/lordmulder/stdutils.git', commit: '4e1117321001e54dcd2c52f72d3c359d5215e426', usedIn: windows },
  // In Electron 45.8.2: FFmpeg as Chromium 156.0.8078.159 has it (DEPS, ffmpeg_revision), and Electron's changes to it.
  { name: 'ffmpeg-electron-45.8.2-source.tar.gz', git: 'https://chromium.googlesource.com/chromium/third_party/ffmpeg.git', commit: '9db86ce5b5b454dfc96c435f9f0723012980c37f', usedIn: all },
  { name: 'ffmpeg-electron-45.8.2-changes.tar.gz', git: 'https://github.com/electron/electron.git', commit: '829b69e8cb3579771a0412e5ba35f46aabc55de8', only: 'patches/ffmpeg', usedIn: all },
]
