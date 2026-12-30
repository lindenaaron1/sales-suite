import { createPrivateKey, webcrypto, X509Certificate } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The name in the certificate. It names no computer and no address, because both change; a joining program asks for exactly this name. */
export const OFFICE_NAME = 'sales-suite-office.internal';

/** The folder of the certificate. A backup takes it along, but only the computer that made the certificate opens a door with it (see `Office`). */
export const officeFolder = (dataFolder: string): string => join(dataFolder, 'office');
const FILE = 'office.pem';

export interface OfficeCertificate {
  /** SECRET: the private key and the certificate, as one text. */
  readonly pem: string;
  /** The certificate alone (DER, base64), which the text for "Join a team" carries. */
  readonly cert: string;
  readonly fingerprint: string;
}

const KEY = /-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/;
const CERT = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/;

/** Reads a key with its certificate. Null when one of them is missing or they don't belong together. */
export function readCertificate(pem: string): OfficeCertificate | null {
  const [key, cert] = [KEY.exec(pem)?.[0], CERT.exec(pem)?.[0]];
  if (!key || !cert) return null;
  try {
    const read = new X509Certificate(cert);
    if (!read.checkPrivateKey(createPrivateKey(key))) return null;
    return { pem: `${key}\n${cert}\n`, cert: read.raw.toString('base64'), fingerprint: read.fingerprint256 };
  } catch {
    return null;
  }
}

/**
 * Makes a key and a certificate that proves it. The certificate is trusted because it is this one, which the invitation
 * carries, and not because of its dates: so they are fixed, and a computer with a wrong clock is not locked out.
 */
export async function makeCertificate(): Promise<OfficeCertificate> {
  // Loaded only now: a program makes this once in its life.
  await import('reflect-metadata');
  const x509 = await import('@peculiar/x509');
  x509.cryptoProvider.set(webcrypto as never);
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } as const;
  const keys = await webcrypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
  const made = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: `01${Buffer.from(webcrypto.getRandomValues(new Uint8Array(15))).toString('hex')}`,
    name: 'CN=Sales Suite office', signingAlgorithm: algorithm, keys: keys as never,
    notBefore: new Date('2020-01-01T00:00:00Z'), notAfter: new Date('2099-12-31T23:59:59Z'),
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true), new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension(['1.3.6.1.5.5.7.3.1']), new x509.SubjectAlternativeNameExtension([{ type: 'dns', value: OFFICE_NAME }]),
    ],
  });
  const key = createPrivateKey({ key: Buffer.from(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)), format: 'der', type: 'pkcs8' }).export({ format: 'pem', type: 'pkcs8' });
  const read = readCertificate(`${String(key)}\n${made.toString('pem')}\n`);
  if (!read) throw new Error('The certificate that was just made does not fit its key.');
  return read;
}

/**
 * Reads the file of the certificate. Null: there is none. A file that is there but can't be read at this moment, because
 * another program holds it or the rights are wrong, is tried again and then the error is thrown. It never counts as "none":
 * a new certificate in its place would lock out every computer that joined.
 */
async function readThere(file: string, patience: number): Promise<string | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      if (attempt >= 5) throw error;
      await new Promise((done) => { setTimeout(done, patience * attempt); });
    }
  }
}

/**
 * The certificate of this main computer, made at the first call. Key and certificate are one file, written under another
 * name first: a write that is cut off can't leave a pair that doesn't fit. Only the person's own account may read it.
 * `patience`: milliseconds before a file that could not be read is tried again.
 */
export async function officeCertificate(dataFolder: string, log: (message: string) => void = () => undefined, patience = 300): Promise<OfficeCertificate> {
  const folder = officeFolder(dataFolder), file = join(folder, FILE);
  const there = await readThere(file, patience);
  const read = there === null ? null : readCertificate(there);
  if (read) return read;
  if (there !== null) {
    log('The certificate of this main computer could not be read. A new one is made: the other computers need a new text for joining.');
    await rename(file, join(folder, 'office.pem.unreadable')).catch(() => undefined);
  }
  const made = await makeCertificate();
  await mkdir(folder, { recursive: true });
  const part = join(folder, `${FILE}.part`);
  await writeFile(part, made.pem, { mode: 0o600 });
  await rename(part, file);
  return made;
}

/** The certificate that lies in the data folder. Null: there is none, or what is there is no key with its certificate. Nothing is made. A file that can't be read is an error. */
export async function presentCertificate(dataFolder: string, patience = 300): Promise<OfficeCertificate | null> {
  const there = await readThere(join(officeFolder(dataFolder), FILE), patience);
  return there === null ? null : readCertificate(there);
}

/** Throws the certificate away. The next one is new, and no computer that joined before knows it. */
export async function forgetCertificate(dataFolder: string): Promise<void> {
  await rm(join(officeFolder(dataFolder), FILE), { force: true });
}
