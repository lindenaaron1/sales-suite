import { useState } from 'react';
import { Button, InlineAlert, Modal, Textarea, type Column } from '../../ui';
import { DesignTable } from '../designs/DesignTable';
import { apiNameProblem } from '../designs/names';
import { NameFields, useRequest } from '../designs/windows';
import type { Design, JsonObject } from '../engine';
import { useFormApi } from '../frame/context';
import { Frame, type SectionProps } from '../frame/Frame';
import { useAskToClose, useDiffers, useGo } from '../frame/leave';
import { pathTo } from '../frame/routes';
import { AppEditor } from './AppEditor';
import { bodyOfTab, type TabBody } from '../../sales/nav/tabs';
import { newApp, type AppBody } from './body';
import { DeleteAppWindow } from './DeleteApp';
import { TabPage } from './TabEditor';

const APP_WORDS = { label: 'App Name', name: 'API Name' };
const TAB_WORDS = { label: 'Tab Label', name: 'API Name' };
function opens(tab: Design<TabBody>): string {
  const { page, object, url } = bodyOfTab(tab as Design<unknown> as Design);
  return page ? `Page: ${page}` : object ? `Object: ${object}` : url ?? 'A page of the program';
}

/** `/builder/apps`: the apps and the tabs; with a name behind it: that app's settings; `/apps/tab/<name>`: a tab. */
export default function Apps({ rest: [name, tab] }: SectionProps) {
  const [making, setMaking] = useState(false);
  if (tab !== undefined) return <Frame section="apps"><TabPage key={tab} name={tab} /></Frame>;
  if (name !== undefined) return <AppEditor key={name} name={name} />;
  const column = (id: string, label: string, width: number, text: (a: Design<AppBody>) => string): Column<Design<AppBody>> => ({ id, label, width, sortable: true, noMenu: true, text, render: text });
  return (
    <Frame section="apps">
      <div className="lb-stack">
      <DesignTable<AppBody> kind="app" title="Apps" over="App Builder" newLabel="New App" onNew={() => setMaking(true)}
        intro="An app is a set of tabs with a name, an icon and a color. Each app you build gets its own place in the strip at the left, and decides which page opens for each object." words={APP_WORDS} labelWidth={180}
        deletion={(app) => (window) => <DeleteAppWindow app={app} {...window} />}
        columns={[column('description', 'Description', 160, (a) => a.body.description ?? ''), column('tabs', 'Tabs', 80, (a) => String(a.body.tabs.length))]} />
      <DesignTable<TabBody> kind="tab" title="Tabs" over="App Builder" words={TAB_WORDS} fixed={{ clone: true, rename: true, remove: true }}
        intro="What each tab is called, and its icon. The tab of a page is made with the page, and the tab of an object with the object."
        columns={[{ id: 'opens', label: 'Opens', width: 170, sortable: true, noMenu: true, text: opens, render: opens }]} />
      </div>
      {making ? <NewApp onClose={() => setMaking(false)} /> : null}
    </Frame>
  );
}

function NewApp({ onClose }: { readonly onClose: () => void }) {
  const api = useFormApi();
  const go = useGo();
  const [named, setNamed] = useState({ label: '', name: '' });
  const [description, setDescription] = useState('');
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useRequest();
  const save = (): void => {
    setTried(true);
    if (!named.label.trim() || apiNameProblem(named.name)) return;
    void run(async () => {
      const label = named.label.trim();
      const { design } = await api.create({ kind: 'app', name: named.name, label, body: newApp(label, description.trim()) as unknown as JsonObject, baseVersion: null, summary: 'Created' });
      saved();
      go(pathTo('apps', design.name));
    });
  };
  const { close, saved } = useAskToClose(useDiffers(named, description), onClose);
  return (
    <Modal title="New App" onClose={close} requiredNote footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save and Open</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <NameFields {...named} onChange={setNamed} showProblems={tried} labelLabel="App Name" nameLabel="API Name" />
        <Textarea label="Description" value={description} maxLength={255} onChange={setDescription} />
      </div>
    </Modal>
  );
}
