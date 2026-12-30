import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChangesView, RecordView } from '../../packages/platform/src/api.js';
import { DesignWatch } from '../src/lib/design-changes';
import { money, shortMoney, signOf, useCurrency } from '../src/lib/money';
import { tellZone, zones } from '../src/lib/time-zone';
import type { CrmRequest } from '../src/sales/api/client';
import { totalText } from '../src/app-builder/reports/view/numbers';
import { wordsAt } from '../src/sales/fields/words';
import { appIcon, lettersOf, textOn } from '../src/shell/app-look';

const settingsWith = (currency: unknown) => ({ settings: { currency } });
afterEach(() => { useCurrency(null); vi.useRealTimers(); });

describe('an app in the strip', () => {
  it('shows its first letters when it has no icon', () => {
    expect(['Equipment', 'Fleet and Tools', 'the shop', 'Bike-Shop 2', 'x', '  ', '東京 店'].map(lettersOf)).toEqual(['Eq', 'FT', 'Sh', 'BS', 'X', '?', '東店']);
  });
  it('writes in the color that can be read on its own', () => {
    expect(['#000000', '#066afe', '#ffffff', '#ffde00'].map(textOn)).toEqual(['#ffffff', '#ffffff', '#181818', '#181818']);
  });
  it('takes only an icon that there is', () => {
    expect([appIcon('standard:lead'), appIcon('standard:made_up'), appIcon(null), appIcon(undefined)]).toEqual(['standard:lead', null, null, null]);
  });
});

describe('the chosen currency', () => {
  it('stands in front of every sum a page writes, and in those of the reports in the browser', () => {
    expect([useCurrency(settingsWith('EUR')), money(1250), shortMoney(-3500), totalText(1250, 'currency')]).toEqual(['EUR', '€1,250.00', '-€3.5K', '€1,250.00']);
    expect([useCurrency(settingsWith('CHF')), money(1250), totalText(1250, 'currency')]).toEqual(['CHF', 'CHF\u00a01,250.00', 'CHF\u00a01,250.00']);
    expect([useCurrency(settingsWith('JPY')), money(1250), totalText(1250, 'currency')]).toEqual(['JPY', '¥1,250', '¥1,250']);
  });
  it('leaves a word of a person alone that begins like a sum', () => {
    useCurrency(settingsWith('EUR'));
    const record = { display: { Name: '$100 off deal', Amount: '€1,250.00' } } as unknown as RecordView;
    expect([wordsAt(record, 'Name'), wordsAt(record, 'Amount')]).toEqual(['$100 off deal', '€1,250.00']);
  });
  it('is the dollar until another one is chosen, and for a choice that makes no sense', () => {
    for (const none of [null, {}, settingsWith('XXX'), settingsWith(7)]) expect(useCurrency(none)).toBe('USD');
    expect([signOf('GBP'), signOf('CHF')]).toEqual(['£', 'CHF']);
  });
});

describe('the time zone', () => {
  it('of this computer is told once, and not when the server has it', async () => {
    const sent: CrmRequest[] = [];
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const send = (request: CrmRequest) => { sent.push(request); return Promise.resolve({ data: { timeZone: here }, generation: null }); };
    expect([await tellZone(send, here), sent.length]).toEqual([false, 0]);
    expect(await tellZone(send, 'Pacific/Chatham')).toBe(true);
    expect(await tellZone(send, 'Pacific/Chatham')).toBe(false);
    expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([['PUT', '/time-zone', { timeZone: here, chosen: false }]]);
  });
  it('can be any that is known, and the one in use', () => {
    const list = zones('Etc/GMT+3');
    expect(['UTC', 'Etc/GMT+3', 'Europe/Berlin', 'America/New_York'].filter((z) => !list.includes(z))).toEqual([]);
    expect(new Set(list).size).toBe(list.length);
  });
});

describe('the watch over the designs', () => {
  const changes = (version: number): ChangesView => ({ version }) as ChangesView;
  /** Answers in this order, then never again. */
  async function run(answers: readonly (number | 'fails')[]): Promise<{ readonly asked: readonly (number | null)[]; readonly told: readonly number[]; readonly waited: readonly number[]; readonly returns: number }> {
    let returns = 0;
    const [asked, told, waited]: [(number | null)[], number[], number[]] = [[], [], []];
    const watch = new DesignWatch((since) => {
      const answer = answers[asked.length];
      asked.push(since);
      if (answer === undefined) return new Promise(() => undefined);
      return answer === 'fails' ? Promise.reject(new Error('away')) : Promise.resolve(changes(answer));
    }, ({ version }) => told.push(version), (ms) => { waited.push(ms); return Promise.resolve(); }, () => { returns += 1; });
    watch.start();
    watch.start();
    await vi.waitFor(() => expect(asked).toHaveLength(answers.length + 1));
    watch.stop();
    return { asked, told, waited, returns };
  }
  it('tells of every other count, but not of the first answer', async () => {
    expect(await run([7, 7, 9])).toMatchObject({ asked: [null, 7, 7, 9], told: [9] });
  });
  it('tells also of a count that went back, as after a database was put back', async () => {
    expect((await run([7, 2])).told).toEqual([2]);
  });
  it('waits longer when the server is away, and goes on from where it was', async () => {
    const { asked, told, waited } = await run([7, 'fails', 8]);
    expect([asked, told, waited[1]]).toEqual([[null, 7, 7, 8], [8], 5_000]);
  });
  it('tells once that the server is back, so a page that could not be opened tries again', async () => {
    expect([(await run([7, 7])).returns, (await run(['fails', 'fails', 7, 7])).returns, (await run([7, 'fails', 7, 'fails', 7])).returns]).toEqual([0, 1, 2]);
  });
  it('says nothing after it was stopped', async () => {
    const told: number[] = [];
    let answer: (view: ChangesView) => void = () => undefined;
    let asked = 0;
    const watch = new DesignWatch(() => { asked += 1; return asked === 1 ? Promise.resolve(changes(1)) : new Promise((go) => { answer = go; }); }, ({ version }) => told.push(version), () => Promise.resolve());
    watch.start();
    await vi.waitFor(() => expect(asked).toBe(2));
    watch.stop();
    answer(changes(2));
    await new Promise((go) => { setTimeout(go, 5); });
    expect([told, asked]).toEqual([[], 2]);
  });
});
