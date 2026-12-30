import { useState } from 'react';
import type { DesignProblem } from '../../../../../packages/platform/src/api';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { messageOf } from '../../../sales/api/client';
import { useLoad } from '../../../sales/api/context';
import { Button, ButtonIcon, ConfirmModal, DragArea, Icon, Illustration, InlineAlert, MenuButton, Spinner, Tabs, useToast, type MenuEntry } from '../../../ui';
import type { Design } from '../../engine';
import { DeleteWindow, VersionsWindow } from '../../designs/windows';
import { forgetUnsaved } from '../../frame/leave';
import { useChangedElsewhere } from '../../frame/changed-elsewhere';
import { useReportApi } from '../api';
import { EditorBar, EditorNotices } from '../editor/EditorBar';
import { useItemEditor } from '../editor/useItemEditor';
import { FilterPanel } from '../filters/FilterPanel';
import { withNewChart } from '../model/chart';
import { firstColumns, firstDate } from '../model/fields';
import { addBlock, addColumn, blocksOf, changePart, chartOf, criteriaOf, crossFiltersOf, groupsOf, hasColumn, isGrouped, isJoined, losesWhenJoined, madeGroupsOf, madeOf, newReport, partOf, putMade, setTimeFrame, timeFrameOf, toJoined, toSingle } from '../model/report';
import { editPath, usePlaces } from '../places';
import { RunPage } from '../run/RunPage';
import { SaveWindow } from '../windows/SaveWindow';
import { BlockTabs } from './BlockTabs';
import { useBooks } from './books';
import { BucketWindow } from './BucketWindow';
import { CreateReport } from './CreateReport';
import { FieldsPanel } from './FieldsPanel';
import { FormulaWindow, madeItem } from './FormulaWindow';
import { Outline, type MadeWindow } from './Outline';
import { Preview } from './Preview';

type Asked = 'save' | 'saveAndRun' | 'saveAs' | 'properties' | 'versions' | 'delete' | 'block' | 'single' | 'joined';

/** `reports/report/<name>`: opens a saved report. */
export function EditReport({ name }: { readonly name: string }) {
  const api = useReportApi();
  const places = usePlaces();
  const design = useLoad(`edit report ${name}`, () => api.designs.design({ kind: 'report', name }));
  if (design.error) return <div className="lb-alone"><Illustration picture="none" title="The report could not be opened." action={<Button onClick={() => places.go(places.list('report'))}>All Reports</Button>}>{design.error}</Illustration></div>;
  if (!design.data) return <div className="lb-alone"><Spinner label="Opening the report" /></div>;
  return <ReportBuilder key={`${design.data.name} ${design.data.version}`} design={design.data} start={design.data.body as JsonObject} onReload={design.reload} />;
}

/** `reports/new-report[/<type>]`: the report type first, then the builder. */
export function NewReport({ type }: { readonly type: string | null }) {
  const api = useReportApi();
  const places = usePlaces();
  const [chosen, setChosen] = useState(type);
  const fields = useLoad(chosen && `new report ${chosen}`, () => api.fields(chosen!));
  if (!chosen) return <div className="lb-alone"><CreateReport onClose={() => places.go(places.list('report'))} onStart={setChosen} /></div>;
  if (fields.error) return <div className="lb-alone"><Illustration picture="none" title="This report type can't be used." action={<Button onClick={() => setChosen(null)}>Choose another</Button>}>{fields.error}</Illustration></div>;
  if (!fields.data) return <div className="lb-alone"><Spinner label="Opening the report builder" /></div>;
  // A new report starts with "My ...".
  const start = { ...newReport(chosen, `New ${fields.data.label} Report`, firstColumns(fields.data)), scope: 'user' };
  const date = firstDate(fields.data);
  return <ReportBuilder design={null} start={date ? setTimeFrame(start, { column: date, interval: 'INTERVAL_CUSTOM', start: null, end: null }) : start} onReload={() => undefined} />;
}

interface ReportBuilderProps { readonly design: Design | null; readonly start: JsonObject; readonly onReload: () => void }
function ReportBuilder({ design: first, start, onReload }: ReportBuilderProps) {
  const api = useReportApi();
  const places = usePlaces();
  const toast = useToast();
  const editor = useItemEditor('report', first, start);
  const { body, change, design, dirty, busy } = editor;
  const elsewhere = useChangedElsewhere(design, dirty, onReload);
  const books = useBooks(body);
  const [chosenBlock, setBlock] = useState(0);
  const [tab, setTab] = useState('outline');
  const [fieldsOpen, setFieldsOpen] = useState(true);
  const [showChart, setShowChart] = useState(true);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [made, setMade] = useState<(MadeWindow & { readonly block: number | null }) | null>(null);
  const [running, setRunning] = useState(false);
  const checked = useLoad(`check ${JSON.stringify(body)}`, () => api.validate('report', body));

  const joined = isJoined(body);
  const block = joined ? Math.min(chosenBlock, Math.max(0, blocksOf(body).length - 1)) : null;
  const part = partOf(body, block);
  const book = books.of(block);
  const disabled = design?.locked === true;
  const problems: readonly DesignProblem[] = checked.data ?? [];
  const grouped = groupsOf(body, 'down').length + groupsOf(body, 'across').length > 0;
  const path = block === null ? '' : `block[${block}].`;
  const setPart = (next: JsonObject): void => change(changePart(body, block, () => next));
  const leaveTo = (href: string): void => { forgetUnsaved(); places.go(href, { replace: true }); };
  const runPath = (name: string): string => places.view('report', name);
  // The cards of the Filters panel: Show Me always has one, and so has the date of a report type with one.
  const count = 1 + criteriaOf(part).length + crossFiltersOf(part).length + (timeFrameOf(part) || book.all.some((f) => f.isDate && f.made === null) ? 1 : 0);

  if (running) return <div className="rp-builder"><RunPage name={design?.name ?? null} body={body} onEdit={() => setRunning(false)} /></div>;

  const saveAndRun = async (): Promise<void> => {
    if (!design) { setAsked('saveAndRun'); return; }
    if (!dirty || await editor.save()) leaveTo(runPath(design.name));
  };
  const startBlock = async (type: string): Promise<void> => {
    setAsked(null);
    try {
      const fields = await api.fields(type);
      change(addBlock(body, type, `${fields.label} block ${blocksOf(body).length + 1}`, firstColumns(fields)));
      setBlock(blocksOf(body).length);
    } catch (e) {
      toast({ variant: 'error', title: messageOf(e) });
    }
  };
  const join = (): void => { setAsked(null); setBlock(0); change(toJoined(body)); };
  const more: MenuEntry[] = [
    { id: 'saveAs', label: 'Save As', onSelect: () => setAsked('saveAs') }, { id: 'properties', label: 'Properties', disabled, onSelect: () => setAsked(design ? 'properties' : 'save') },
    { id: 'versions', label: 'Versions', disabled: !design || dirty, onSelect: () => setAsked('versions') }, { id: 'delete', label: 'Delete', disabled: !design || disabled, onSelect: () => setAsked('delete') },
  ];
  const format = (
    <MenuButton className="rp-format" label={joined ? 'Joined Report' : 'Report'} variant="base" align="start" disabled={disabled} items={[
      { type: 'header', label: 'Choose report format' }, { id: 'report', label: 'Report', checked: !joined, onSelect: () => { if (joined) setAsked('single'); } },
      { id: 'joined', label: 'Joined Report', checked: joined, onSelect: () => { if (!joined) { if (losesWhenJoined(body)) setAsked('joined'); else join(); } } },
    ]} />
  );
  return (
    <div className="rp-builder">
      <EditorBar editor={editor} over={format} after={<span className="rp-bar-type">{book.type?.label ?? text(part['reportType'])}</span>}>
        {chartOf(body)
          ? <ButtonIcon icon="utility:chart" label={showChart ? 'Hide Chart' : 'Show Chart'} variant={showChart ? 'brand' : 'border-filled'} aria-pressed={showChart} onClick={() => setShowChart(!showChart)} />
          : <Button icon="utility:chart" disabled={disabled || !grouped} title={grouped ? undefined : 'Group the report first: a chart shows its groups.'} onClick={() => { setShowChart(true); change(withNewChart(body)); }}>Add Chart</Button>}
        <Button disabled={busy || disabled} onClick={() => void saveAndRun()}>Save &amp; Run</Button>
        <span className="slds-button-group" role="group">
          <Button disabled={busy || disabled || !dirty} onClick={() => (design ? void editor.save() : setAsked('save'))}>Save</Button>
          <MenuButton icon="utility:down" label="More save options" variant="border-filled" items={more} />
        </span>
        <Button onClick={() => places.go(places.list('report'))}>Close</Button>
        <Button variant="brand" onClick={() => (design && !dirty ? places.go(runPath(design.name)) : setRunning(true))}>Run</Button>
      </EditorBar>
      <EditorNotices editor={editor} onReload={onReload} />
      {elsewhere}
      {books.error ? <InlineAlert variant="error">{books.error}</InlineAlert> : null}
      <DragArea>
        <div className="rp-builder-body">
          {fieldsOpen
            ? <FieldsPanel book={book} disabled={disabled} isUsed={(f) => hasColumn(part, f) || isGrouped(body, f)} onAdd={(f) => setPart(addColumn(part, f.name))} onClose={() => setFieldsOpen(false)} />
            : <button type="button" className="rp-rail" aria-label="Expand Fields" onClick={() => setFieldsOpen(true)}><Icon name="utility:right" size="x-small" /><span>Fields</span></button>}
          <div className="rp-side">
            <Tabs label="Report settings" value={tab} onChange={setTab} tabs={[{ id: 'outline', label: 'Outline' }, { id: 'filters', label: `Filters (${count})`, error: problems.some((p) => p.severity === 'error' && /filter|scope/i.test(p.at ?? '')) }]} />
            <div className="rp-side-body">
              {block !== null ? <BlockTabs body={body} block={block} disabled={disabled} onBlock={setBlock} onAdd={() => setAsked('block')} onChange={change} /> : null}
              {tab === 'outline' ? <Outline body={body} part={part} book={book} groupable={books.groupable} problems={problems} path={path} disabled={disabled} onChange={change} onPart={setPart} onMade={(w) => setMade({ ...w, block: w.list === 'aggregates' ? null : block })} />
                : book.type ? <FilterPanel key={path} body={part} book={book} problems={problems} path={path} onChange={setPart} onlyValues={disabled} /> : <Spinner size="small" />}
            </div>
          </div>
          <Preview body={body} bookOf={books.of} disabled={disabled} showChart={showChart} onChange={change} onPart={(at, to) => change(changePart(body, at, to))} onMade={(w, at) => setMade({ ...w, block: at })} />
        </div>
      </DragArea>
      {made?.list === 'buckets' ? (
        <BucketWindow part={partOf(body, made.block)} book={books.of(made.block)} item={madeItem(partOf(body, made.block), 'buckets', made.name)} source={made.source} onClose={() => setMade(null)}
          onApply={(item) => { change(changePart(body, made.block, (p) => putMade(p, 'buckets', item))); setMade(null); }} />
      ) : null}
      {made && made.list !== 'buckets' ? (
        <FormulaWindow body={body} block={made.block} books={books} list={made.list} item={madeItem(partOf(body, made.block), made.list, made.name)} onClose={() => setMade(null)}
          onApply={(item) => { change(changePart(body, made.block, (p) => putMade(p, made.list, item))); setMade(null); }} />
      ) : null}
      {asked === 'save' || asked === 'saveAndRun' ? <SaveWindow kind="report" title="Save Report" body={body} start={{ label: editor.label, folder: text(body['folder']) }} onClose={() => setAsked(null)} onSaved={(d) => leaveTo(asked === 'save' ? editPath('report', d.name) : runPath(d.name))} /> : null}
      {asked === 'saveAs' ? <SaveWindow kind="report" title="Save Report As" body={body} start={{ label: `Copy of ${editor.label}`.slice(0, 80), folder: text(body['folder']) }} onClose={() => setAsked(null)} onSaved={(d) => { setAsked(null); leaveTo(editPath('report', d.name)); }} /> : null}
      {asked === 'properties' && design ? <SaveWindow kind="report" title="Report Properties" body={body} design={design} start={{ label: editor.label, folder: text(body['folder']) }} onClose={() => setAsked(null)} onSaved={(d) => { setAsked(null); editor.took(d); }} /> : null}
      {asked === 'versions' && design ? <VersionsWindow design={design} onClose={() => setAsked(null)} onRestored={() => { setAsked(null); onReload(); }} /> : null}
      {asked === 'delete' && design ? <DeleteWindow design={design} onClose={() => setAsked(null)} onDone={() => leaveTo(places.list('report'))} /> : null}
      {asked === 'block' ? <CreateReport title="Add Block" action="Add Block" onClose={() => setAsked(null)} onStart={(type) => void startBlock(type)} /> : null}
      {asked === 'single' ? <ConfirmModal title="Change the report format" confirmLabel="Continue" onCancel={() => setAsked(null)} onConfirm={() => { setAsked(null); change(toSingle(body)); }}>Only the first block stays. The other blocks and the formulas of the joined report go. You can take this back with Undo.</ConfirmModal> : null}
      {asked === 'joined' ? (
        <ConfirmModal title="Change the report format" confirmLabel="Continue" onCancel={() => setAsked(null)} onConfirm={join}>
          {chartOf(body) || madeOf(body, 'aggregates').length > 0 ? 'The chart and the summary formulas go, because a joined report has its own. ' : ''}{madeGroupsOf(body).length > 0 ? 'Groups by a bucket or a row-level formula become columns, because every block has its own buckets and formulas. ' : ''}You can take this back with Undo.
        </ConfirmModal>
      ) : null}
    </div>
  );
}
