import { useState } from 'react';
import { Button, ConfirmModal, InlineAlert, Modal, Spinner, Tabs, useToast } from '../../../ui';
import type { TabBody } from '../../../sales/nav/tabs';
import type { AppBody } from '../../apps/body';
import type { PageAssignment } from '../../api/client';
import { useNeeds } from '../../designs/needs';
import { useRequest } from '../../designs/windows';
import { assignmentsOf, HOME_TARGET, type Design, type PageAssignmentBody, type PageBody } from '../../engine';
import { useApi, useDesigns } from '../../frame/context';
import { ensureTab } from './appTab';
import { AssignWizard } from './AssignWizard';
import { useObjectWords } from './preview';

export interface ActivationProps {
  /** As it was saved last. */
  readonly page: Design<PageBody>;
  readonly onClose: () => void;
  readonly onChanged: (page: Design<PageBody>) => void;
}
type Asked = { readonly what: 'org' | 'app' } | { readonly what: 'remove'; readonly list: readonly PageAssignment[]; readonly text: string };

const placeOf = ({ app, role }: PageAssignmentBody): PageAssignment => ({ app, role: role ?? null });

/** "Activation": who sees the page. Everything here is saved at once. */
export function Activation({ page, onClose, onChanged }: ActivationProps) {
  const api = useApi();
  const toast = useToast();
  const { body } = page;
  const object = useObjectWords(body.sobjectType);
  const assignments = useDesigns<PageAssignmentBody>('pageAssignment');
  const apps = useDesigns<AppBody>('app');
  const pages = useDesigns<PageBody>('page');
  const { busy, error, run } = useRequest();
  const [tab, setTab] = useState('org');
  const [asked, setAsked] = useState<Asked | null>(null);
  const { guard, question } = useNeeds('Activate Anyway');

  const send = (list: readonly PageAssignment[], said: string): void => void run(async () => {
    const active = await guard((confirmed) => api.activate(page, { version: page.version, assignment: list, ...confirmed }));
    if (!active) return;
    setAsked(null);
    assignments.reload();
    onChanged({ ...page, activeVersion: active.activeVersion });
    toast({ variant: 'success', title: said });
  });
  const assign = (list: readonly PageAssignment[]): void => send(list, `"${page.label}" was activated.`);

  if (body.type === 'AppPage') return (
    <>
      <AppPageActivation page={page} busy={busy} error={error} onClose={onClose} onSwitch={(on) => void run(async () => {
        const active = await guard((confirmed) => api.activate(page, { version: on ? page.version : null, ...confirmed }));
        if (!active) return;
        if (on) await ensureTab(api, page);
        onChanged({ ...page, activeVersion: active.activeVersion });
        toast({ variant: 'success', title: on ? `"${page.label}" was activated.` : `"${page.label}" was deactivated.` });
      })} />
      {question}
    </>
  );

  const target = body.type === 'HomePage' ? HOME_TARGET : body.sobjectType;
  const mine = (assignments.data ?? []).map((a) => a.body).filter((a) => a.pageOrSobjectType === target);
  const at = assignmentsOf(mine, page.name);
  const appLabel = (name: string | null): string => apps.data?.find((a) => a.name === name)?.label ?? name ?? '';
  const pageLabel = (name: string): string => pages.data?.find((p) => p.name === name)?.label ?? name;
  const orgNow = mine.find((a) => !a.app);
  const what = body.type === 'HomePage' ? 'the Home page' : `${object.one} records`;
  const kind = body.type === 'HomePage' ? 'home page' : 'record page';
  const row = (a: PageAssignmentBody) => (
    <tr key={a.app}>
      <th scope="row">{appLabel(a.app)}</th><td>{apps.data?.find((x) => x.name === a.app)?.body.description}</td><td>Desktop</td>
      <td><div className="lb-table-actions"><Button variant="base" onClick={() => setAsked({ what: 'remove', list: [{ ...placeOf(a), remove: true }], text: appLabel(a.app) })}>Remove</Button></div></td>
    </tr>
  );
  const table = (list: readonly PageAssignmentBody[]) => (list.length ? (
    <table className="lb-table"><thead><tr><th scope="col">App Name</th><th scope="col">Description</th><th scope="col">Form Factor</th><th scope="col"><span className="slds-assistive-text">Actions</span></th></tr></thead><tbody>{list.map(row)}</tbody></table>
  ) : <p className="lb-weak">No assignments yet.</p>);
  const removeAll = (list: readonly PageAssignmentBody[]) => (list.length > 1 ? <Button onClick={() => setAsked({ what: 'remove', list: list.map((a) => ({ ...placeOf(a), remove: true })), text: `all ${list.length} places` })}>Remove Assignments</Button> : null);

  const org = (
    <div className="lb-form">
      {at.org.length ? (
        <><p>This page is the default for everything that has no page of its own.</p><div><Button onClick={() => setAsked({ what: 'remove', list: [{ app: null, role: null, remove: true }], text: 'apps without a page of their own' })}>Remove as Default</Button></div></>
      ) : (
        <><p>Set this page as the default for {what}. It shows unless an app has a page of its own.</p>{orgNow ? <p>The default now is "{pageLabel(orgNow.page)}".</p> : null}<div><Button variant="brand" disabled={busy} onClick={() => setAsked({ what: 'org' })}>Assign as Default</Button></div></>
      )}
    </div>
  );
  const app = <div className="lb-form"><p>Set this page as the default for {what} in some apps only.</p><h3 className="lb-heading">Assignments ({at.app.length})</h3>{table(at.app)}<div className="lb-buttons"><Button variant="brand" onClick={() => setAsked({ what: 'app' })}>Assign as App Default</Button>{removeAll(at.app)}</div></div>;

  return (
    <>
      <Modal title={`Activation: ${page.label}`} size="medium" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
        <p>A {kind} can be assigned at two levels:</p>
        <ul className="lb-bullets">
          <li>The default {kind} shows {body.type === 'HomePage' ? '' : 'for an object '}unless an app has a page of its own.</li>
          <li>The page of an app comes before the default page.</li>
        </ul>
        {error && !asked ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <div className="lb-steps">{assignments.data && apps.data ? <Tabs label="Levels" value={tab} onChange={setTab} tabs={[{ id: 'org', label: 'DEFAULT', content: org }, { id: 'app', label: 'APP DEFAULT', content: app }]} /> : <Spinner />}</div>
      </Modal>
      {asked?.what === 'org' && !question ? (
        <ConfirmModal title="Assign as Default" confirmLabel="Save" busy={busy} onCancel={() => setAsked(null)} onConfirm={() => assign([{ app: null, role: null }])}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          <p>"{page.label}" becomes the default for {what} on desktop{orgNow ? `, in place of "${pageLabel(orgNow.page)}"` : ''}.</p>
        </ConfirmModal>
      ) : null}
      {asked?.what === 'app' && !question ? (
        <AssignWizard title="Assign as App Default" apps={apps.data ?? []} pageName={page.name} pageLabel={pageLabel} busy={busy} error={error}
          now={(name) => mine.find((a) => a.app === name && !a.role) ?? orgNow} onClose={() => setAsked(null)} onSave={assign} />
      ) : null}
      {asked?.what === 'remove' ? (
        <ConfirmModal title="Remove Assignments" confirmLabel="Remove" busy={busy} onCancel={() => setAsked(null)} onConfirm={() => send(asked.list, 'The assignment was removed.')}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          <p>"{page.label}" won't be the page for {asked.text} any more. The next less specific page shows there, or the object's default page.</p>
        </ConfirmModal>
      ) : null}
      {question}
    </>
  );
}

interface AppPageActivationProps {
  readonly page: Design<PageBody>;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSwitch: (on: boolean) => void;
}
/** An app page is opened from a tab, so it is only switched on or off. */
function AppPageActivation({ page, busy, error, onClose, onSwitch }: AppPageActivationProps) {
  const on = page.activeVersion !== null;
  const tabs = useDesigns<TabBody>('tab');
  const apps = useDesigns<AppBody>('app');
  const own = (tabs.data ?? []).filter((t) => t.body.page?.toLowerCase() === page.name.toLowerCase()).map((t) => t.name);
  const shown = (apps.data ?? []).filter((a) => a.body.tabs?.some((t) => own.includes(t))).map((a) => `"${a.label}"`);
  return (
    <Modal title={`Activation: ${page.label}`} onClose={onClose} footer={<><Button onClick={onClose}>Close</Button><Button variant="brand" disabled={busy} onClick={() => onSwitch(!on)}>{on ? 'Deactivate' : 'Activate'}</Button></>}>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <p>{on ? 'This page is active. People open it from a tab in an app.' : 'Activate this page, then add it to an app under Navigation Items.'}</p>
      {shown.length ? <p>Deactivating it also takes its tab out of the navigation of {shown.join(', ')}.</p> : null}
    </Modal>
  );
}
