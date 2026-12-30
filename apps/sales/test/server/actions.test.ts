import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mergedUrl } from '../../src/server/pages/actions.js';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 4 }); }, 180_000);
afterAll(() => world.close());

const later = (): void => { world.clock.now = new Date(world.clock.now.getTime() + 60_000); };

describe('buttons', () => {
  it('never dial or write an e-mail', () => {
    const from = { labels: { Line: 'tel:+15555550100' }, record: null, user: {} };
    expect(mergedUrl('tel:+15555550100', from)).toBeNull();
    expect(mergedUrl('{!$Label.Line}', from)).toBeNull();
    expect(mergedUrl('mailto:tester@example.com', from)).toBeNull();
    expect(mergedUrl('{!Lead.Site}', { ...from, record: { Site: ' MailTo:tester@example.com' } })).toBeNull();
    expect(mergedUrl('https://example.com/a', from)).toBe('https://example.com/a');
  });

  it('start the automation that stands in their address, and none that a value of a record or a text names', () => {
    const from = { labels: { Map: '/flow/Clear_Out' }, record: { Site: '/flow/Clear_Out', Part: 'flow', Name: 'Clear_Out', Id: '00Q1' }, user: {} };
    expect(mergedUrl('/flow/Set_Reminder?recordId={!Lead.Id}', from)).toBe('/flow/Set_Reminder?recordId=00Q1');
    for (const url of ['{!Lead.Site}', ' {!Lead.Site} ', '{!$Label.Map}', '/{!Lead.Part}/Clear_Out', '/flow/{!Lead.Name}', '/flow/Clear_{!Lead.Part}']) expect(mergedUrl(url, from), url).toBeNull();
  });

  it('have the label and the fields of their design', async () => {
    expect((await world.call('GET', '/actions/Convert')).body).toMatchObject({ label: 'Convert', type: 'standard', body: null });
    const design = await world.core.platform.designs.getActive(world.core.systemContext(), { kind: 'quickAction', name: 'Task.NewTask' });
    expect((await world.call('GET', '/actions/NewTask')).body).toMatchObject({ name: 'NewTask', label: design!.label, type: 'standard', body: design!.body });
    expect((await world.call('GET', '/actions/Task.NewTask')).body).toMatchObject({ type: 'quickAction', label: design!.label });
    for (const name of ['ChangeOwner', 'Call', 'Lead.Not_There', 'constructor']) expect((await world.call('GET', `/actions/${name}`)).status, name).toBe(404);
  });
});

describe('a record that somebody else saved in between', () => {
  const opened = async (id: string): Promise<string> => (await world.call('GET', `/records/Lead/${id}?fields=LastModifiedDate`)).body.values.LastModifiedDate;

  it('is not changed from a page that is old', async () => {
    const id = await world.lead();
    const lastModified = await opened(id);
    later();
    expect((await world.call('PATCH', `/records/Lead/${id}`, { values: { Title: 'Owner' } })).status).toBe(200);
    const late = await world.call('PATCH', `/records/Lead/${id}`, { values: { Status: 'Contacted' }, lastModified });
    expect(late).toMatchObject({ status: 409, body: { current: await opened(id) } });
  });

  it('is left out of a change of several, and the others are saved', async () => {
    const [first, second] = [await world.lead(), await world.lead(1)];
    const [was, is] = [await opened(first), await opened(second)];
    later();
    await world.call('PATCH', `/records/Lead/${first}`, { values: { Title: 'Owner' } });
    const { status, body } = await world.call('PATCH', '/records/Lead', { updates: [{ id: first, values: { Title: 'Clerk' }, lastModified: was }, { id: second, values: { Title: 'Clerk' }, lastModified: is }] });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.results).toMatchObject([{ id: first, ok: false, errors: [{ code: 'STALE_RECORD' }] }, { id: second, ok: true }]);
  });
});

describe('e-mail templates', () => {
  const values = { name: 'First hello', folder: 'Beginnings', subject: 'Hello {{{Recipient.FirstName}}}', html: '<p onclick="x()">Hello {{{Recipient.FirstName}}}</p><script>x()</script>', shared: false };
  const names = async () => (await world.call('GET', '/email-templates')).body.templates.map((t: { name: string }) => t.name);

  it('are kept clean, and a page that is old changes none', async () => {
    const made = await world.call('POST', '/email-templates', values);
    expect(made).toMatchObject({ status: 200, body: { name: 'First hello', folder: 'Beginnings', html: '<p>Hello {{{Recipient.FirstName}}}</p>', version: 1 } });
    const path = `/email-templates/${made.body.id}`;
    expect(await names()).toEqual(['First hello']);
    const saved = await world.call('PUT', path, { ...values, subject: 'Hello', version: 1 });
    expect(saved).toMatchObject({ status: 200, body: { subject: 'Hello' } });
    expect((await world.call('PUT', path, { ...values, version: 1 })).status).toBe(409);
    expect((await world.call('PUT', path, { ...values, name: 'Second hello', version: saved.body.version }))).toMatchObject({ status: 200, body: { name: 'Second hello' } });
    expect((await world.call('DELETE', path)).body).toEqual({ ok: true });
    expect(await names()).toEqual([]);
  });

  it('need a name', async () => {
    expect(await world.call('POST', '/email-templates', { ...values, name: ' ' })).toMatchObject({ status: 400, body: { message: 'Enter a template name.' } });
  });
});
