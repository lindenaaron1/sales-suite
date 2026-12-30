import type { ReactNode } from 'react';
import { ListHeader, Tabs } from '../../ui';
import { Frame } from '../frame/Frame';
import { useGo } from '../frame/leave';
import { pathTo } from '../frame/routes';
import './data.css';

const TABS = [{ id: 'import', label: 'Import' }, { id: 'export', label: 'Export' }] as const;
export type DataTab = (typeof TABS)[number]['id'];

/** The Data part of the Builder's menu, with its pages as tabs. */
export function DataFrame({ tab, children }: { readonly tab: DataTab; readonly children: ReactNode }) {
  const go = useGo();
  return (
    <Frame section="data">
      <div className="dt-top"><ListHeader icon="standard:data_model" objectLabel="App Builder" title="Data" /></div>
      <Tabs label="Data" className="dt-tabs" value={tab} onChange={(id) => go(id === 'import' ? pathTo('data') : pathTo('data', id))}
        tabs={TABS.map((t) => ({ ...t, content: t.id === tab ? <div className="dt-page">{children}</div> : undefined }))} />
    </Frame>
  );
}
