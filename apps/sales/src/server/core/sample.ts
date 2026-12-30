import type { SampleDataView } from '@sales-suite/platform/api';
import type { RunContext } from '@sales-suite/platform';
import type { Core } from './core.js';
import type { SalesUser } from './users.js';

/** The only record a new installation holds. */
export const SAMPLE_LEAD = {
  LastName: 'TEST LEAD (delete me)', Company: 'Example Test Company', Email: 'test@example.com', Phone: '555-0100', Description: 'This is a made-up test lead. You can delete it.',
} as const;

const keptId = async ({ db }: Pick<RunContext, 'db'>): Promise<string | null> => (await db.query<{ record_id: string }>('SELECT record_id FROM crm_sample')).rows[0]?.record_id ?? null;

/** Once in the life of a database, whatever becomes of the lead afterwards. */
export async function makeSample({ db, platform }: Pick<Core, 'db' | 'platform'>, owner: SalesUser): Promise<void> {
  if (await keptId({ db })) return;
  const ctx = { ...platform.context(owner, 'migration', db), withoutAutomations: true };
  if (!(await platform.records.objects(ctx)).some((o) => o.name === 'Lead')) return;
  await platform.records.transaction(ctx, async (tx) => {
    const { id } = await platform.records.create(tx, 'Lead', { ...SAMPLE_LEAD, OwnerId: owner.id });
    await tx.db.query('INSERT INTO crm_sample (record_id) VALUES ($1)', [id]);
  });
}

/** A lead that a person gave a name or an e-mail address of its own is a real one, and no longer sample data. */
export async function sampleThere({ platform }: Pick<Core, 'platform'>, ctx: RunContext): Promise<SampleDataView> {
  const id = await keptId(ctx);
  const lead = id === null ? null : await platform.records.get(ctx, 'Lead', id, ['LastName', 'Email']);
  return { there: lead?.values['LastName'] === SAMPLE_LEAD.LastName && lead.values['Email'] === SAMPLE_LEAD.Email };
}

/** For good: nobody wants a made-up record in the recycle bin. */
export async function deleteSample({ platform }: Pick<Core, 'platform'>, ctx: RunContext): Promise<SampleDataView> {
  const id = await keptId(ctx);
  if (id === null) return { there: false };
  await platform.records.transaction(ctx, async (tx) => {
    if (!(await sampleThere({ platform }, tx)).there) return;
    await platform.records.remove(tx, 'Lead', id);
    const { items } = await platform.records.recycleBin(tx, { object: 'Lead' });
    if (items.some((item) => item.id === id)) await platform.records.eraseDeleted(tx, 'Lead', [id]);
  });
  return sampleThere({ platform }, ctx);
}
