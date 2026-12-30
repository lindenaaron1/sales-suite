import { useEffect, useState } from 'react';
import type { SearchView } from '../../../../packages/platform/src/api.js';
import { Button, Card, iconOr, Illustration, useToast, VerticalNavigation } from '../../ui';
import { messageOf } from '../api/client';
import { objectNamed, useCrm, useLoad, useSession } from '../api/context';
import { RecordsTable } from '../components/related';
import { useNavigation } from '../nav/context';
import { Answer, CardStencil } from '../ui/Stencil';
import { usePageTitle } from './title';

type Group = SearchView['groups'][number];

/** "Search Results": the best of every object, or all the results of one. */
export function SearchPage({ q, object }: { readonly q: string; readonly object: string | null }) {
  const crm = useCrm();
  const session = useSession();
  const { links, go } = useNavigation();
  const setTitle = usePageTitle();
  useEffect(() => { setTitle({ title: q ? `${q} - Search` : 'Search' }); }, [setTitle, q]);
  const short = q.replace(/[^\p{L}\p{N}]/gu, '').length < 2;
  const all = useLoad(short ? null : q, () => crm.search(q));
  if (short) return <div className="slds-card dl-list-none"><Illustration picture="assistant" title="Enter at least two characters to search." /></div>;
  const plural = (name: string): string => objectNamed(session, name)?.labelPlural ?? name;
  return (
    <div className="dl-search">
      <div className="slds-card dl-search-side">
        <VerticalNavigation label="Search results" current={object ?? 'top'} onSelect={(id) => go(links.search(q, id === 'top' ? null : id))}
          sections={[{ id: 'results', label: 'Search Results', items: [{ id: 'top', label: 'Top Results' }, ...(all.data?.groups ?? []).map((g) => ({ id: g.object, label: plural(g.object), count: g.total }))] }]} />
      </div>
      <div className="dl-stack">
        <Answer of={all} wait={<CardStencil rows={8} columns={4} />}>{({ groups }) => {
          if (!groups.length) return <div className="slds-card dl-list-none"><Illustration picture="assistant" title={`Don't give up yet!`}>There are no results for &quot;{q}&quot;. Check the spelling, or use fewer words.</Illustration></div>;
          return object ? <OneObject key={`${q}/${object}`} q={q} object={object} /> : groups.map((g) => <GroupCard key={g.object} group={g} title={plural(g.object)} icon={objectNamed(session, g.object)?.icon ?? ''} more={g.total > g.records.length ? links.search(q, g.object) : null} />);
        }}</Answer>
      </div>
    </div>
  );
}

function GroupCard({ group, title, icon, more, children }: { readonly group: Group; readonly title: string; readonly icon: string; readonly more: string | null; readonly children?: React.ReactNode }) {
  const count = `${group.total > group.records.length ? `${group.records.length}+` : group.total} ${group.total === 1 ? 'Result' : 'Results'}`;
  return <Card flush title={title} icon={iconOr(icon)} actions={<span className="dl-none">{count}</span>} footer={more ? <a href={more}>View More</a> : undefined}><RecordsTable list={{ object: group.object, columns: group.columns, label: title }} records={group.records} />{children}</Card>;
}

function OneObject({ q, object }: { readonly q: string; readonly object: string }) {
  const crm = useCrm();
  const session = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const def = objectNamed(session, object);
  const found = useLoad(`${q}/${object}`, async (): Promise<Group> => (await crm.search(q, object)).groups[0] ?? { object, columns: [], records: [], total: 0 });
  const more = async (group: Group): Promise<void> => {
    setBusy(true);
    try {
      const next = (await crm.search(q, object, group.records.length)).groups[0];
      if (next) found.set({ ...group, records: [...group.records, ...next.records] });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };
  return <Answer of={found} wait={<CardStencil rows={8} columns={4} />}>{(group) => <GroupCard group={group} title={def?.labelPlural ?? object} icon={def?.icon ?? ''} more={null}>{group.records.length < group.total && <div className="dl-cl-more"><Button disabled={busy} onClick={() => void more(group)}>Show more</Button></div>}</GroupCard>}</Answer>;
}
