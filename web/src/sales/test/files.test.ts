import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpTransport } from '../api/http';
import { fileFrom, uploadInParts, type CrmRequest, type Transport } from '../api/client';

afterEach(() => vi.unstubAllGlobals());

const MB = 1024 * 1024;
function catching(): { readonly sent: CrmRequest[]; readonly send: Transport } {
  const sent: CrmRequest[] = [];
  return { sent, send: (request) => { sent.push(request); return Promise.resolve({ data: { n: sent.length }, generation: null }); } };
}

describe('files', () => {
  it('sends a small file in one request, without part numbers', async () => {
    const { sent, send } = catching();
    await uploadInParts(send, '/files', new File([new Uint8Array(9 * MB)], 'a.pdf'), { recordId: '00QX' });
    expect(sent).toHaveLength(1);
    expect([...sent[0]!.form!.keys()]).toEqual(['recordId', 'file']);
  });
  it('cuts a large file into parts that all carry its name', async () => {
    const { sent, send } = catching();
    expect(await uploadInParts(send, '/files', new File([new Uint8Array(20 * MB)], 'a.pdf', { type: 'application/pdf' }))).toEqual({ n: 3 });
    const forms = sent.map((s) => s.form!);
    expect(forms.map((f) => [f.get('part'), f.get('parts'), (f.get('file') as File).size / MB])).toEqual([['1', '3', 9], ['2', '3', 9], ['3', '3', 2]]);
    expect(new Set(forms.map((f) => f.get('uploadId'))).size).toBe(1);
    expect(forms.every((f) => (f.get('file') as File).name === 'a.pdf' && (f.get('file') as File).type === 'application/pdf')).toBe(true);
  });
  it('refuses a file over 50 MB before sending any of it', async () => {
    const { sent, send } = catching();
    await expect(uploadInParts(send, '/files', new File([new Uint8Array(50 * MB + 1)], 'a.pdf'))).rejects.toThrow('50 MB');
    expect(sent).toHaveLength(0);
  });
  it('tells a JSON file from the address of a large file', async () => {
    const send = httpTransport();
    const answer = (headers: Record<string, string>) => vi.stubGlobal('fetch', () => Promise.resolve(new Response('{"url":"https://example.com/x"}', { headers: { 'content-type': 'application/json', ...headers } })));
    answer({});
    expect(await fileFrom(send, '/files/1/content')).toEqual({ url: 'https://example.com/x' });
    answer({ 'content-disposition': 'attachment; filename="x.json"' });
    expect(await fileFrom(send, '/files/1/content')).toBeInstanceOf(Blob);
  });
});
