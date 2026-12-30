import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { BuilderHeader, Button, ConfirmModal, DragArea, InlineAlert, Modal, useToast, type LookupItem } from '../../../ui';
import type { PageCheck } from '../../api/client';
import { messageOf, type OpenDesign } from '../../api/client';
import { LockedNotice, VersionsWindow } from '../../designs/windows';
import type { Design, PageBody } from '../../engine';
import { findItem } from '../../engine';
import { useApi, useDescribe, useDesigns, useSession } from '../../frame/context';
import { useChangedElsewhere } from '../../frame/changed-elsewhere';
import { useAskToLeave, useUnsaved } from '../../frame/leave';
import { isOwnPage } from '../OpenPageWindow';
import { Activation } from './Activation';
import { AnalyzeWindow } from './Analyze';
import { Canvas, type Zoom } from './Canvas';
import { ChangeTemplate } from './ChangeTemplate';
import { Palette } from './Palette';
import { useActionChoices, useObjectWords, usePreview } from './preview';
import { Properties } from './Properties';
import { SHORTCUTS, useShortcuts } from './shortcuts';
import { edit, isDirty, startEditor, type PageDraft } from './state';
import { Toolbar } from './Toolbar';
import { DynamicActions, DynamicForms } from './Upgrades';
import { useSave } from './useSave';

export interface PageEditorProps {
  /** As the server has it; null for a page that was never saved. */
  readonly design: OpenDesign<PageBody> | null;
  readonly draft: PageDraft;
  /** An old version, to look at only. */
  readonly viewing: number | null;
  readonly onBack: () => void;
  readonly onNewPage: () => void;
  readonly onOpenPage: () => void;
  readonly onGoToPage: (name: string, version?: number) => void;
  readonly onSaved: (design: Design<PageBody>) => void;
  /** Loads the page from the server again. */
  readonly onReload: () => void;
}
type Window = { readonly what: 'template' | 'activation' | 'versions' | 'saved' | 'save first' | 'help' } | { readonly what: 'upgrade'; readonly id: string };

/** The App Builder: the components at the left, the page in the middle, the properties at the right. */
export function PageEditor({ design: opened, draft, viewing, onBack, onNewPage, onOpenPage, onGoToPage, onSaved, onReload }: PageEditorProps) {
  const api = useApi();
  const toast = useToast();
  const ask = useAskToLeave();
  const { user } = useSession();
  const [design, setDesign] = useState<Design<PageBody> | null>(opened);
  const [state, dispatch] = useReducer(edit, null, () => startEditor(draft, opened === null));
  const { body, name } = state.now;
  const readOnly = Boolean(opened?.locked) || viewing !== null;
  const dirty = !readOnly && isDirty(state);
  useUnsaved(dirty);
  const elsewhere = useChangedElsewhere(viewing === null ? design : null, dirty, onReload);

  const [zoom, setZoom] = useState<Zoom>('shrink');
  const [recordId, setRecordId] = useState<string | null>(null);
  const [window_, setWindow] = useState<Window | null>(null);
  const [tried, setTried] = useState(false);
  const close = (): void => setWindow(null);

  const describe = useDescribe(body.sobjectType);
  const object = useObjectWords(body.sobjectType);
  const preview = usePreview(body, recordId);
  const actions = useActionChoices(body.sobjectType);
  const pages = useDesigns<PageBody>('page');
  const fieldLabel = useCallback((field: string) => describe?.fields.find((f) => f.name === field)?.label ?? field, [describe]);

  const saving = useSave({
    state, dispatch, design, describe,
    onSaved: (saved, isNew) => {
      setDesign(saved);
      setTried(false);
      pages.reload();
      onSaved(saved);
      if (isNew) setWindow({ what: 'saved' });
    },
  });
  const save = (): void => { setTried(true); void saving.save(); };
  useShortcuts({ state, dispatch, readOnly, onSave: () => { if (dirty && !saving.busy) save(); } });

  const [analyzing, setAnalyzing] = useState(false);
  const check = useCheck(api.analyzePage, analyzing ? body : state.saved?.body ?? body);

  const shown = useMemo<Design<PageBody>>(() => design ?? { kind: 'page', id: 'new', name, label: body.masterLabel, body, version: 0, activeVersion: null, locked: false, lockReason: null, ownerId: null, updatedAt: '', updatedBy: user.id }, [design, name, body, user.id]);
  const record: LookupItem | null = preview.data?.record ? { id: preview.data.record.id, label: String(preview.data.record.values['Name'] ?? preview.data.record.values['Subject'] ?? preview.data.record.id) } : null;
  const change = (next: PageBody, said?: string, select: string | null = null): void => { dispatch({ type: 'edit', body: next, select }); close(); if (said) toast({ variant: 'success', title: said }); };

  const latest = [...(pages.data ?? [])].filter(isOwnPage).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const menu = [
    { type: 'header' as const, label: 'LAST MODIFIED PAGES' }, ...latest.map((p) => ({ id: p.name, label: p.label, checked: p.name === design?.name || undefined, onSelect: () => onGoToPage(p.name) })), { type: 'divider' as const },
    { id: ' new', label: 'New Page', icon: 'utility:add' as const, onSelect: onNewPage }, { id: ' open', label: 'Open Page', icon: 'utility:open_folder' as const, onSelect: onOpenPage },
    { id: ' versions', label: 'Versions and Restore', icon: 'utility:clock' as const, disabled: design === null, onSelect: () => ask(() => setWindow({ what: 'versions' })) },
  ];
  const upgrading = window_?.what === 'upgrade' ? { page: body, identifier: window_.id, layout: preview.data?.layout?.name ?? null, onClose: close, onDone: (next: PageBody, said: string) => change(next, said, window_.id) } : null;
  const isDetail = window_?.what === 'upgrade' && findItem(body, window_.id)?.component?.componentName === 'force:detailPanel';
  const { newer, problems } = saving;
  const dismiss = <Button variant="base" onClick={saving.clear}>Dismiss</Button>;
  const activate = (): void => setWindow({ what: dirty || design === null ? 'save first' : 'activation' });
  const saveThenActivate = async (): Promise<void> => {
    close();
    setTried(true);
    if (await saving.save()) setWindow({ what: 'activation' });
  };
  return (
    <div className="lb-builder">
      <BuilderHeader name="App Builder" onBack={onBack} backLabel="Back" menus={[{ id: 'pages', label: 'Pages', icon: 'utility:page', items: menu }]} title={body.masterLabel} onHelp={() => setWindow({ what: 'help' })} />
      <Toolbar state={state} dispatch={dispatch} readOnly={readOnly} zoom={zoom} onZoom={setZoom} record={record} onRecord={setRecordId} onRefresh={preview.reload} advice={check.data?.recommendations.length ?? 0}
        onAnalyze={() => setAnalyzing(true)} onActivation={activate} canActivate={viewing === null && !opened?.locked} dirty={dirty} saving={saving.busy} onSave={save} />
      <DragArea>
        <div className="lb-builder-body">
          {readOnly ? null : <Palette state={state} dispatch={dispatch} fields={body.type === 'RecordPage' ? describe?.fields ?? [] : null} objectLabel={object.one} onRefresh={preview.reload} />}
          <div className="lb-builder-middle">
            {opened?.locked ? <LockedNotice design={opened} /> : null}
            {viewing !== null && design ? <InlineAlert variant="info">You are looking at version {viewing}. <Button variant="base" onClick={() => setWindow({ what: 'versions' })}>Restore it</Button> or <Button variant="base" onClick={() => onGoToPage(design.name)}>go back to the current version</Button>.</InlineAlert> : null}
            {elsewhere}
            {saving.error ? <InlineAlert variant="error">{saving.error} {dismiss}</InlineAlert> : null}
            {problems.length ? (
              <InlineAlert variant={problems.some((p) => p.level === 'error') ? 'error' : 'warning'}>
                <strong>{problems.some((p) => p.level === 'error') ? 'The page was not saved. Fix this first:' : 'The page was saved. Something to look at:'}</strong>
                <ul className="lb-bullets">{problems.map((p, i) => <li key={i}>{p.at !== null && findItem(body, p.at) ? <button type="button" onClick={() => dispatch({ type: 'select', id: p.at })}>{p.message}</button> : p.message}</li>)}</ul>{dismiss}
              </InlineAlert>
            ) : null}
            <Canvas state={state} dispatch={dispatch} design={shown} preview={preview.data} previewError={preview.error} actions={actions} fieldLabel={fieldLabel} zoom={zoom} readOnly={readOnly} />
          </div>
          <Properties state={state} dispatch={dispatch} fieldLabel={fieldLabel} readOnly={readOnly} tried={tried} onChangeTemplate={() => setWindow({ what: 'template' })} onUpgrade={(id) => setWindow({ what: 'upgrade', id })} />
        </div>
      </DragArea>

      {analyzing ? <AnalyzeWindow check={check.data} loading={check.loading} error={check.error} onClose={() => setAnalyzing(false)} onSelect={(id) => dispatch({ type: 'select', id })} /> : null}
      {window_?.what === 'template' ? <ChangeTemplate page={body} onClose={close} onDone={(next) => change(next)} /> : null}
      {upgrading ? isDetail ? <DynamicForms {...upgrading} /> : <DynamicActions {...upgrading} /> : null}
      {window_?.what === 'activation' && design ? <Activation page={design} onClose={close} onChanged={(page) => { setDesign(page); pages.reload(); }} /> : null}
      {window_?.what === 'versions' && design ? <VersionsWindow design={{ ...design, version: pages.data?.find((p) => p.name === design.name)?.version ?? design.version }} onClose={close} onRestored={() => { close(); if (viewing === null) onReload(); else onGoToPage(design.name); }} onView={(v) => { close(); onGoToPage(design.name, v); }} /> : null}
      {window_?.what === 'saved' ? (
        <ConfirmModal title="Page Saved" cancelLabel="Not Yet" confirmLabel="Activate" onCancel={close} onConfirm={() => setWindow({ what: 'activation' })}>Your page must be activated before it's visible to your users.</ConfirmModal>
      ) : null}
      {window_?.what === 'save first' ? <ConfirmModal title="Save Page" confirmLabel="Save" onCancel={close} onConfirm={() => void saveThenActivate()}>Save your changes before you choose who sees this page.</ConfirmModal> : null}
      {saving.question}
      {newer !== null ? (
        <Modal title="A newer version was saved" onClose={saving.clear} footerStart={<Button onClick={() => { saving.clear(); ask(onReload); }}>Open the Newer Version</Button>} footer={<><Button onClick={saving.clear}>Cancel</Button><Button variant="brand" disabled={saving.busy} onClick={() => void saving.save(newer)}>Save Mine</Button></>}>
          <p>Someone saved version {newer} of this page while you were working on it. Save yours on top of it, or open the newer one and lose your changes. Both stay under Versions.</p>
        </Modal>
      ) : null}
      {window_?.what === 'help' ? (
        <Modal title="Help" onClose={close} footer={<Button variant="brand" onClick={close}>Close</Button>}>
          <p>Drag a component from the left onto the page, click it, and set it up at the right. Save keeps your work; Activation decides who sees the page.</p>
          <table className="lb-table"><thead><tr><th scope="col">Keys</th><th scope="col">What they do</th></tr></thead><tbody>{SHORTCUTS.map((s) => <tr key={s.keys}><th scope="row">{s.keys}</th><td>{s.text}</td></tr>)}</tbody></table>
        </Modal>
      ) : null}
    </div>
  );
}

/** Analyze, a moment after the last change. */
function useCheck(analyze: (page: PageBody) => Promise<PageCheck>, body: PageBody) {
  const [now, setNow] = useState<{ readonly data: PageCheck | null; readonly loading: boolean; readonly error: string | null }>({ data: null, loading: true, error: null });
  useEffect(() => {
    let current = true;
    setNow((n) => ({ ...n, loading: true }));
    const wait = setTimeout(() => {
      analyze(body).then((data) => { if (current) setNow({ data, loading: false, error: null }); }, (e: unknown) => { if (current) setNow({ data: null, loading: false, error: messageOf(e) }); });
    }, 600);
    return () => { current = false; clearTimeout(wait); };
  }, [analyze, body]);
  return now;
}
