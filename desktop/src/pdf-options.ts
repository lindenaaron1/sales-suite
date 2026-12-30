type Length = string | number | undefined
export interface PageOptions {
  format?: string
  landscape?: boolean
  margin?: { top?: Length; right?: Length; bottom?: Length; left?: Length }
  headerTemplate?: string
  footerTemplate?: string
  displayHeaderFooter?: boolean
  printBackground?: boolean
}

const PER_INCH: Record<string, number> = { px: 96, in: 1, cm: 2.54, mm: 25.4, pt: 72 }

/** '0.5in', '12mm', '36px' or a number of pixels, in inches. */
export function inches(length: Length): number {
  if (length === undefined || length === '') return 0
  if (typeof length === 'number') return length / 96
  const found = /^([\d.]+)\s*(px|in|cm|mm|pt)?$/.exec(length.trim())
  const value = Number(found?.[1])
  if (!found || !Number.isFinite(value)) throw new Error(`Unknown length: ${length}`)
  return value / PER_INCH[found[2] ?? 'px']!
}

/** Turns the page options the server uses into Electron's, so that a PDF looks the same as one printed by Chrome. */
export function printOptions(options: PageOptions) {
  const { margin = {} } = options
  return {
    pageSize: options.format ?? 'Letter',
    landscape: options.landscape ?? false,
    printBackground: options.printBackground ?? false,
    displayHeaderFooter: options.displayHeaderFooter ?? false,
    headerTemplate: options.headerTemplate ?? '',
    footerTemplate: options.footerTemplate ?? '',
    margins: { top: inches(margin.top), right: inches(margin.right), bottom: inches(margin.bottom), left: inches(margin.left) },
    generateTaggedPDF: true,
  }
}

const NO_SCRIPTS = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">`

/**
 * A page to print is a finished page: no script in it runs, as in the Chrome that prints on a server.
 * The rule goes to the first place where the page reads it before anything else.
 */
export function withoutScripts(html: string): string {
  for (const place of [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /^\s*<!doctype[^>]*>/i]) {
    const found = place.exec(html)
    if (found) return `${html.slice(0, found.index + found[0].length)}${NO_SCRIPTS}${html.slice(found.index + found[0].length)}`
  }
  return `${NO_SCRIPTS}${html}`
}

/**
 * Which requests of a printed page are let through: the page file itself, once, and what the page carries inside it.
 * Nothing is fetched from anywhere, neither from the network nor from the person's files.
 */
export function letThrough(request: { url: string; resourceType: string }, first: boolean): boolean {
  if (first && request.resourceType === 'mainFrame' && request.url.startsWith('file:')) return true
  return /^(data|blob):/i.test(request.url)
}
