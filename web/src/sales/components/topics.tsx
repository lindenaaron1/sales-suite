import { useState } from 'react';
import { numberOf, textOf } from '../../../../packages/platform/src/page-engine/index.js';
import { Button, Card, Input, Pill, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useChanges, useCrm, useLoad, useSession, useTellChanges } from '../api/context';
import { useLinks } from '../nav/context';
import { usePage } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { Answer } from '../ui/Stencil';

/** Topics are everyone's, labels are a person's own; both are words put on a record through a link of their own. */
interface Kind { readonly word: string; readonly link: string; readonly toWord: string; readonly toRecord: string; readonly own: boolean }
const TOPICS: Kind = { word: 'Topic', link: 'TopicAssignment', toWord: 'TopicId', toRecord: 'EntityId', own: false };
export const LABELS: Kind = { word: 'UserDefinedLabel', link: 'UserDefinedLabelAssignment', toWord: 'LabelId', toRecord: 'RecordId', own: true };

/** The words on one record, with what adds and removes them. */
export function useWords(kind: Kind, recordId: string | null) {
  const crm = useCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const { user } = useSession();
  const words = useLoad(recordId && `${kind.link}:${recordId}`, async () => {
    const { records } = await crm.query({ object: kind.link, fields: [kind.toWord], filters: [{ field: kind.toRecord, operator: 'equals', value: recordId }], limit: 200 });
    return records.map((r) => ({ link: r.id, id: String(r.values[kind.toWord]), name: r.display[kind.toWord] ?? '' }));
  });
  useChanges([{ object: kind.link, id: '*' }], words.reload);
  const attempt = async (work: () => Promise<unknown>): Promise<boolean> => {
    try {
      await work();
      tell([{ object: kind.link, id: '*' }]);
      return true;
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
      return false;
    }
  };
  const add = (name: string): Promise<boolean> => attempt(async () => {
    const own = kind.own ? [{ field: 'OwnerId', operator: 'equals', value: user.id } as const] : [];
    const { records } = await crm.query({ object: kind.word, fields: ['Name'], filters: [{ field: 'Name', operator: 'equals', value: name, literal: true }, ...own], limit: 1 });
    const id = records[0]?.id ?? (await crm.create(kind.word, { values: { Name: name } })).id;
    if (!words.data?.some((w) => w.id === id)) await crm.create(kind.link, { values: { [kind.toWord]: id, [kind.toRecord]: recordId } });
  });
  const remove = (link: string): Promise<boolean> => attempt(() => crm.remove(kind.link, link));
  return { words, add, remove };
}

function WordsCard({ kind, title, placeholder, most, icon }: { readonly kind: Kind; readonly title: string; readonly placeholder: string; readonly most: number; readonly icon: 'standard:topic' | 'standard:topic2' }) {
  const { record, made, mode } = usePage();
  const links = useLinks();
  const { words, add, remove } = useWords(kind, record && !made && mode === 'run' ? record.id : null);
  const [text, setText] = useState('');
  const put = async (): Promise<void> => { if (text.trim() && (await add(text.trim()))) setText(''); };
  return (
    <Card title={title} icon={icon}>
      <div className="dl-form">
        {words.data && <div className="dl-pills">{words.data.slice(0, most).map((w) => <Pill key={w.link} label={w.name} href={links.record(kind.word, w.id)} onRemove={() => void remove(w.link)} />)}</div>}
        {record && <form className="dl-row-line" onSubmit={(e) => { e.preventDefault(); void put(); }}><Input className="dl-row-main" label={placeholder} hideLabel placeholder={placeholder} value={text} onChange={setText} maxLength={80} /><Button type="submit" disabled={!text.trim()}>Add</Button></form>}
      </div>
    </Card>
  );
}

const Topics = ({ component }: ComponentProps) => <WordsCard kind={TOPICS} title={textOf(component, 'title')} placeholder={textOf(component, 'placeholder')} most={numberOf(component, 'numTopics') || 5} icon="standard:topic" />;

function MyLabels() {
  const { record } = usePage();
  const crm = useCrm();
  const links = useLinks();
  const { user } = useSession();
  const mine = useLoad(record ? null : 'mine', () => crm.query({ object: 'UserDefinedLabel', fields: ['Name'], filters: [{ field: 'OwnerId', operator: 'equals', value: user.id }], sort: [{ field: 'Name', direction: 'asc' }], limit: 100 }));
  if (record) return <WordsCard kind={LABELS} title="My Labels" placeholder="Search Labels..." most={100} icon="standard:topic2" />;
  return <Card title="My Labels" icon="standard:topic2"><Answer of={mine}>{({ records }) => (records.length ? <div className="dl-pills">{records.map((r) => <Pill key={r.id} label={r.display['Name'] ?? ''} href={links.record('UserDefinedLabel', r.id)} />)}</div> : <p className="dl-none">You have no labels yet.</p>)}</Answer></Card>;
}

function Trending({ component }: ComponentProps) {
  const crm = useCrm();
  const links = useLinks();
  const most = numberOf(component, 'numTopics') || 5;
  const top = useLoad('trending', async () => {
    const { records } = await crm.query({ object: 'TopicAssignment', fields: ['TopicId'], sort: [{ field: 'CreatedDate', direction: 'desc' }], limit: 500 });
    const counts = new Map<string, { readonly name: string; readonly n: number }>();
    for (const r of records) {
      const id = String(r.values['TopicId']);
      counts.set(id, { name: r.display['TopicId'] ?? '', n: (counts.get(id)?.n ?? 0) + 1 });
    }
    return [...counts].map(([id, c]) => ({ id, ...c })).sort((a, b) => b.n - a.n);
  });
  return <Card title={textOf(component, 'title')} icon="standard:topic"><Answer of={top}>{(list) => (list.length ? <ul className="dl-rows">{list.slice(0, most).map((t) => <li key={t.id}><a href={links.record('Topic', t.id)}>{t.name}</a></li>)}</ul> : <p className="dl-none">No topics are trending right now.</p>)}</Answer></Card>;
}

export const WORDS: readonly DrawnComponent[] = [
  { name: 'forceChatter:topicsOnRecord', draw: Topics },
  { name: 'forceChatter:trendingTopics', draw: Trending },
  { name: 'runtime_sales_labels:myLabels', draw: MyLabels },
];
