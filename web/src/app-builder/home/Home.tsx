import type { MouseEvent } from 'react';
import { useDesignChanges } from '../../lib/design-changes';
import { Button, Card, Icon, InlineAlert, Spinner, type IconName } from '../../ui';
import { KINDS, openPath } from '../designs/names';
import { useApi, useLoad, useMoment, usePersonName } from '../frame/context';
import { useGo } from '../frame/leave';
import { pathTo, type SectionId } from '../frame/routes';

const TILES: readonly { readonly id: SectionId; readonly title: string; readonly text: string; readonly icon: IconName }[] = [
  { id: 'pages', title: 'Pages', text: 'Record pages, home pages and app pages.', icon: 'standard:lightning_component' },
  { id: 'objects', title: 'Objects and Fields', text: 'Fields, page layouts, compact layouts, buttons, paths and validation rules.', icon: 'standard:entity' },
  { id: 'list-views', title: 'List Views', text: 'The lists on each tab: their columns, filters and order.', icon: 'standard:lead_list' },
  { id: 'automations', title: 'Automations', text: 'What happens by itself, and when.', icon: 'standard:flow' },
  { id: 'texts', title: 'Texts', text: 'Button names, messages, the e-mail signature and e-mail templates.', icon: 'standard:text' },
  { id: 'reports', title: 'Reports and Dashboards', text: 'Reports, report types, folders and dashboards.', icon: 'standard:report' },
  { id: 'apps', title: 'Apps', text: 'The name, the icon, the tabs and which page opens where.', icon: 'standard:app' },
  { id: 'data', title: 'Data', text: 'Import records from a file, and export them.', icon: 'standard:settings' },
  { id: 'history', title: 'History', text: 'Every change, with who, when and what, and a way back.', icon: 'standard:record_update' },
];

/** Whom the server names for what came with the program. */
const CAME_WITH = 'Sales Suite';
const plain = (e: MouseEvent): boolean => !(e.ctrlKey || e.metaKey || e.shiftKey);

/** The first page: the parts of the Builder, and what changed last. */
export function Home() {
  const api = useApi();
  const go = useGo();
  const person = usePersonName();
  const moment = useMoment();
  const last = useLoad('last changes', () => api.history());
  useDesignChanges(last.reload);
  const changes = last.data?.entries.filter((e) => person(e.by) !== CAME_WITH);
  const link = (path: string) => ({ href: path, onClick: (e: MouseEvent) => { if (plain(e)) { e.preventDefault(); go(path); } } });
  return (
    <>
      <header className="lb-home-head">
        <h1 className="lb-title">App Builder</h1>
        <Button variant="brand" icon="utility:magicwand" onClick={() => go('/settings/ai')}>Build with AI</Button>
      </header>
      <ul className="lb-tiles">
        {TILES.map((t) => (
          <li key={t.id}><a className="lb-tile" {...link(pathTo(t.id))}><Icon name={t.icon} size="medium" /><span><strong>{t.title}</strong><span className="lb-weak">{t.text}</span></span></a></li>
        ))}
      </ul>
      <Card title="Last changes" icon="standard:record_update" footer={<a {...link(pathTo('history'))}>View All</a>}>
        {last.error ? <InlineAlert variant="error">{last.error}</InlineAlert> : null}
        {last.loading && !last.data ? <Spinner size="small" /> : null}
        <ul className="lb-changes">
          {changes?.slice(0, 8).map((e) => {
            const path = openPath(e.ref);
            return (
              <li key={e.id}>
                <span className="lb-weak">{KINDS[e.ref.kind].one}</span> {path ? <a {...link(path)}>{e.label}</a> : e.label}: {e.summary}
                <span className="lb-weak"> {person(e.by)}{e.throughAi ? ' through AI' : ''}, {moment(e.at)}</span>
              </li>
            );
          })}
          {changes?.length === 0 ? <li className="lb-weak">Nothing has been changed yet.</li> : null}
        </ul>
      </Card>
    </>
  );
}
