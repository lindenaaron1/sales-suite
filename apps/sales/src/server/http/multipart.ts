import { BadInput } from '@sales-suite/app-builder';

export interface UploadedFile {
  readonly name: string;
  readonly contentType: string;
  readonly bytes: Buffer;
}

export interface Multipart {
  readonly file: UploadedFile | null;
  readonly fields: Readonly<Record<string, string>>;
}

const CRLF = Buffer.from('\r\n');
const HEADERS_END = Buffer.from('\r\n\r\n');
const MAX_PARTS = 20;
const MAX_FIELD = 100_000;

const broken = (): BadInput => new BadInput('The upload could not be read. Try again.');

/** Reads a whole `multipart/form-data` body: text parts, and at most one file. */
export function readMultipart(body: Buffer, contentType: string): Multipart {
  const match = /boundary=(?:"([^"]{1,70})"|([^;\s]{1,70}))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary) throw broken();
  const mark = Buffer.from(`--${boundary}`);

  const fields: Record<string, string> = {};
  let file: UploadedFile | null = null;
  let at = body.indexOf(mark);
  for (let parts = 0; at !== -1; parts += 1) {
    if (parts > MAX_PARTS) throw broken();
    let start = at + mark.length;
    if (body.subarray(start, start + 2).toString('latin1') === '--') return { file, fields };
    if (!body.subarray(start, start + 2).equals(CRLF)) throw broken();
    start += 2;
    const headersEnd = body.indexOf(HEADERS_END, start);
    const next = headersEnd === -1 ? -1 : body.indexOf(Buffer.concat([CRLF, mark]), headersEnd + 2);
    if (next === -1) throw broken();
    const headers = body.subarray(start, headersEnd).toString('utf8');
    const content = body.subarray(Math.min(headersEnd + 4, next), next);

    const name = parameter(headers, 'name');
    const fileName = parameter(headers, 'filename');
    if (name === null) throw broken();
    if (fileName !== null) {
      if (file) throw new BadInput('Send one file at a time.');
      file = { name: cleanFileName(fileName), contentType: /^content-type:\s*([\w.+-]+\/[\w.+-]+)/im.exec(headers)?.[1]?.toLowerCase() ?? 'application/octet-stream', bytes: Buffer.from(content) };
    } else {
      if (content.length > MAX_FIELD) throw broken();
      fields[name] = content.toString('utf8');
    }
    at = next + 2;
  }
  throw broken();
}

function parameter(headers: string, name: string): string | null {
  const line = /^content-disposition:.*$/im.exec(headers)?.[0] ?? '';
  const value = new RegExp(`[;\\s]${name}="((?:[^"\\\\]|\\\\.)*)"`, 'i').exec(line)?.[1];
  // Browsers write a quote inside a file name as %22 and leave a backslash as it is.
  return value === undefined ? null : value.replaceAll('\\"', '"').replaceAll('%22', '"');
}

export function cleanFileName(name: string): string {
  const last = name.split(/[\\/]/).at(-1)!.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim().replace(/^\.+/, '');
  return last.slice(-200) || 'file';
}
