import { createPrivateKey, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { forgetCertificate, makeCertificate, OFFICE_NAME, officeCertificate, officeFolder, presentCertificate, readCertificate } from '../../src/server/office/certificate.js';

/** Every file the program writes, with the rights it asks for: Windows does not show them on the file itself. */
const written = vi.hoisted(() => [] as { file: string; mode: unknown }[]);
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const writeFile: typeof real.writeFile = (file, data, options) => { written.push({ file: String(file), mode: typeof options === 'object' && options !== null ? options.mode : undefined }); return real.writeFile(file, data, options); };
  return { ...real, writeFile, default: { ...real, writeFile } };
});

const folder = mkdtempSync(join(tmpdir(), 'office-certificate-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const KEY = /-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/, CERT = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/;

describe('the certificate of a main computer', () => {
  it('fits its key, names no computer and does not depend on the clock', async () => {
    const made = await makeCertificate();
    const cert = new X509Certificate(CERT.exec(made.pem)![0]);
    expect(cert.checkPrivateKey(createPrivateKey(KEY.exec(made.pem)![0]))).toBe(true);
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(cert.subjectAltName).toBe(`DNS:${OFFICE_NAME}`);
    expect(cert.subject).toBe('CN=Sales Suite office');
    expect(cert.ca).toBe(false);
    expect(new Date(cert.validFrom).getUTCFullYear()).toBe(2020);
    expect(new Date(cert.validTo).getUTCFullYear()).toBe(2099);
    expect(cert.publicKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
    expect(made.cert).toBe(cert.raw.toString('base64'));
    expect(made.fingerprint).toBe(cert.fingerprint256);
    expect((await makeCertificate()).fingerprint).not.toBe(made.fingerprint);
  });

  it('is made once and then read from the folder that goes into backups', async () => {
    const first = await officeCertificate(folder);
    expect(readdirSync(officeFolder(folder))).toEqual(['office.pem']);
    expect(await officeCertificate(folder)).toEqual(first);
    // Only the person's own account reads the key: asked for when the file is written, and seen on it where the system knows such rights.
    expect(written.filter((one) => one.file.includes('office.pem'))).toEqual([{ file: join(officeFolder(folder), 'office.pem.part'), mode: 0o600 }]);
    if (process.platform !== 'win32') expect(statSync(join(officeFolder(folder), 'office.pem')).mode & 0o077).toBe(0);
  });

  it('tells what lies in the folder without making anything', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'office-certificate-'));
    try {
      expect(await presentCertificate(empty)).toBeNull();
      expect(readdirSync(empty)).toEqual([]);
      const made = await officeCertificate(empty);
      expect(await presentCertificate(empty)).toEqual(made);
      // What is no key with its certificate counts as none.
      writeFileSync(join(officeFolder(empty), 'office.pem'), made.pem.slice(0, 200));
      expect(await presentCertificate(empty)).toBeNull();
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('never takes a file it can not read for no file: nothing new is made, and the file stays', async () => {
    const other = mkdtempSync(join(tmpdir(), 'office-certificate-'));
    try {
      const first = await officeCertificate(other);
      const file = join(officeFolder(other), 'office.pem');
      // The file is there, and reading it fails: here a folder stands in its place. A virus scanner or wrong rights do the same for a moment.
      renameSync(file, join(officeFolder(other), 'kept.pem'));
      mkdirSync(file);
      const said: string[] = [];
      await expect(officeCertificate(other, (message) => said.push(message), 1)).rejects.toMatchObject({ code: expect.stringMatching(/^(EISDIR|EPERM|EACCES)$/) });
      await expect(presentCertificate(other, 1)).rejects.toMatchObject({ code: expect.stringMatching(/^(EISDIR|EPERM|EACCES)$/) });
      expect(said).toEqual([]);
      expect(readdirSync(officeFolder(other)).sort()).toEqual(['kept.pem', 'office.pem']);
      expect(statSync(file).isDirectory()).toBe(true);
      // It is tried again some times first. The file is back a moment later: the same certificate, and nobody is locked out.
      const reading = officeCertificate(other, (message) => said.push(message), 200);
      setTimeout(() => { rmSync(file, { recursive: true }); renameSync(join(officeFolder(other), 'kept.pem'), file); }, 50);
      expect(await reading).toEqual(first);
      expect(said).toEqual([]);
      expect(existsSync(join(officeFolder(other), 'office.pem.unreadable'))).toBe(false);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('is not fooled by a write that was cut off, or by a key of another certificate', async () => {
    const first = await officeCertificate(folder);
    // A program that was ended in the middle of writing leaves only the file under the other name.
    writeFileSync(join(officeFolder(folder), 'office.pem.part'), first.pem.slice(0, 200));
    expect(await officeCertificate(folder)).toEqual(first);
    const other = await makeCertificate();
    expect(readCertificate(`${KEY.exec(other.pem)![0]}\n${CERT.exec(first.pem)![0]}\n`)).toBeNull();
    expect(readCertificate(CERT.exec(first.pem)![0])).toBeNull();
    expect(readCertificate(first.pem.slice(0, 300))).toBeNull();
    expect(readCertificate('')).toBeNull();
  });

  it('makes a new one when the file can no longer be read, and says so', async () => {
    const first = await officeCertificate(folder);
    writeFileSync(join(officeFolder(folder), 'office.pem'), 'not a certificate');
    const said: string[] = [];
    const next = await officeCertificate(folder, (message) => said.push(message));
    expect(next.fingerprint).not.toBe(first.fingerprint);
    expect(said).toHaveLength(1);
    expect(readCertificate(readFileSync(join(officeFolder(folder), 'office.pem'), 'utf8'))).toEqual(next);
  });

  it('can be thrown away, so that every joined computer needs a new text', async () => {
    const first = await officeCertificate(folder);
    await forgetCertificate(folder);
    expect((await officeCertificate(folder)).fingerprint).not.toBe(first.fingerprint);
  });
});
