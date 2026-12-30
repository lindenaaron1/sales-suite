import { useState, type ReactNode } from 'react';
import { Button, Checkbox, InlineAlert, Input, Modal, RichTextEditor, Textarea, type Column } from '../../ui';
import type { OpenDesign } from '../api/client';
import { DesignTable } from '../designs/DesignTable';
import { apiNameProblem } from '../designs/names';
import { DeleteWindow, NameFields, useRequest, VersionsWindow } from '../designs/windows';
import { programText, textProblem, type Design, type JsonObject } from '../engine';
import { useFormApi } from '../frame/context';
import { Frame, type SectionProps } from '../frame/Frame';
import { useAskToClose, useDiffers, useGo, useUnsaved } from '../frame/leave';
import { pathTo } from '../frame/routes';
import { Facts, Opened, SetupCard, useDraftOf, useGoSaved, useOpenDesign, useSaveDesign } from '../objects/shared';

interface TextBody { readonly value?: string; readonly description?: string; readonly category?: string }
interface TemplateBody { readonly folder?: string | null; readonly subject?: string; readonly html?: string }

/** Texts that people may change but not delete: the program or a page shows them. */
const stays = (name: string): boolean => name === 'Talking_Points' || programText(name) !== undefined;

const BACK = { label: 'Texts', to: pathTo('texts') };
const cut = (text: string): string => (text.length > 70 ? `${text.slice(0, 69)}…` : text);
const column = <B,>(id: string, label: string, width: number, text: (d: Design<B>) => string): Column<Design<B>> => ({ id, label, width, sortable: true, noMenu: true, text, render: (d) => cut(text(d)) });

/** `/texts`, and one of them: `/texts/text/<name>`, `/texts/template/<name>`, `/texts/setting/<name>`. */
export default function Texts({ rest: [kind, name] }: SectionProps) {
  return (
    <Frame section="texts">
      {name === undefined ? <Lists /> : kind === 'template' ? <Template key={name} name={name} /> : kind === 'setting' ? <Setting key={name} name={name} /> : <Text key={name} name={name} />}
    </Frame>
  );
}

function Lists() {
  const [making, setMaking] = useState(false);
  return (
    <div className="lb-stack">
      <DesignTable<TextBody> kind="text" title="Texts" labelWidth={230} onNew={() => setMaking(true)} fixed={{ clone: true, rename: true }} deletion={(d) => (stays(d.name) ? null : undefined)}
        intro="The names of the standard buttons, messages, and the words of e-mails and notes. Automations and formulas read any text here as $Label.<API name>. Words that stand on a page, a field or an automation are changed there."
        columns={[column('value', 'Text', 260, (d) => d.body.value ?? ''), column('category', 'Kind', 110, (d) => d.body.category ?? '')]} />
      <DesignTable<TemplateBody> kind="emailTemplate" title="Email Templates" fixed={{ clone: true }} intro="Made with &quot;Save as New Template&quot; in the Email window."
        columns={[column('subject', 'Subject', 220, (d) => d.body.subject ?? ''), column('folder', 'Folder', 100, (d) => d.body.folder ?? '')]} />
      <DesignTable<TextBody> kind="setting" title="Settings" fixed={{ clone: true, rename: true, remove: true }} columns={[column('description', 'Description', 360, (d) => d.body.description ?? '')]} />
      {making ? <NewText onClose={() => setMaking(false)} /> : null}
    </div>
  );
}

function NewText({ onClose }: { readonly onClose: () => void }) {
  const api = useFormApi();
  const go = useGo();
  const [named, setNamed] = useState({ label: '', name: '' });
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useRequest();
  const save = (): void => {
    setTried(true);
    if (!named.label.trim() || apiNameProblem(named.name)) return;
    void run(async () => {
      const { design } = await api.create({ kind: 'text', name: named.name, label: named.label.trim(), body: { value: '', description: '', category: 'Own texts' }, baseVersion: null, summary: 'Created' });
      saved();
      go(pathTo('texts', 'text', design.name));
    });
  };
  const { close, saved } = useAskToClose(useDiffers(named), onClose);
  return (
    <Modal title="New Text" onClose={close} requiredNote footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save and Open</Button></>}>
      <div className="lb-form">{error ? <InlineAlert variant="error">{error}</InlineAlert> : null}<NameFields {...named} onChange={setNamed} showProblems={tried} /></div>
    </Modal>
  );
}

function Text({ name }: { readonly name: string }) {
  const loaded = useOpenDesign<TextBody>({ kind: 'text', name });
  return <Opened of={loaded}>{(design) => <TextEditor design={design} onSaved={loaded.reload} />}</Opened>;
}
function TextEditor({ design, onSaved }: { readonly design: OpenDesign<TextBody>; readonly onSaved: () => void }) {
  const known = programText(design.name);
  const { draft, set, dirty } = useDraftOf({ value: design.body.value ?? '', description: design.body.description ?? '' }, `${design.version}`);
  const problem = textProblem(design.name, draft.value);
  const fills = Object.entries(known?.fills ?? {});
  return (
    <Editor design={design} dirty={dirty} problem={problem} body={{ ...design.body, ...draft }} onSaved={onSaved} deletable={!stays(design.name)}>
      <Textarea label="Text" readOnly={design.locked} rows={draft.value.length > 80 || draft.value.includes('\n') ? 8 : 2} value={draft.value} error={problem} onChange={(value) => set((d) => ({ ...d, value }))} />
      {known?.value && draft.value !== known.value && !design.locked ? <p><Button variant="base" onClick={() => set((d) => ({ ...d, value: known.value }))}>Use the usual words</Button> <span className="lb-weak">{cut(known.value)}</span></p> : null}
      {known ? <p className="lb-weak">{known.description}</p> : <Textarea label="Description" readOnly={design.locked} maxLength={1000} value={draft.description} onChange={(description) => set((d) => ({ ...d, description }))} />}
      {fills.length ? <Facts title="Filled in by the program" rows={fills.map(([hole, what]) => [`{{${hole}}}`, what])} /> : null}
    </Editor>
  );
}

function Template({ name }: { readonly name: string }) {
  const loaded = useOpenDesign<TemplateBody>({ kind: 'emailTemplate', name });
  return <Opened of={loaded}>{(design) => <TemplateEditor design={design} onSaved={loaded.reload} />}</Opened>;
}
function TemplateEditor({ design, onSaved }: { readonly design: OpenDesign<TemplateBody>; readonly onSaved: () => void }) {
  const { draft, set, dirty } = useDraftOf({ folder: design.body.folder ?? '', subject: design.body.subject ?? '', html: design.body.html ?? '' }, `${design.version}`);
  return (
    <Editor design={design} dirty={dirty} problem={null} body={{ ...design.body, ...draft, folder: draft.folder.trim() || null }} onSaved={onSaved} deletable>
      <Input label="Folder" value={draft.folder} maxLength={80} disabled={design.locked} onChange={(folder) => set((d) => ({ ...d, folder }))} />
      <Input label="Subject" value={draft.subject} maxLength={255} disabled={design.locked} onChange={(subject) => set((d) => ({ ...d, subject }))} />
      <RichTextEditor label="Email Body" value={draft.html} disabled={design.locked} minHeight={220} onChange={(html) => set((d) => ({ ...d, html }))} />
    </Editor>
  );
}

interface EditorProps {
  readonly design: OpenDesign<TextBody> | OpenDesign<TemplateBody>;
  readonly body: object;
  readonly dirty: boolean;
  readonly problem: string | null;
  readonly deletable: boolean;
  readonly onSaved: () => void;
  readonly children: ReactNode;
}
function Editor({ design, body, dirty, problem, deletable, onSaved, children }: EditorProps) {
  const go = useGo();
  const goSaved = useGoSaved();
  const { busy, error, save } = useSaveDesign();
  const [open, setOpen] = useState<'versions' | 'delete' | null>(null);
  useUnsaved(dirty);
  const submit = (): void => save({ kind: design.kind, name: design.name, label: design.label, body: body as JsonObject, baseVersion: design.version }, onSaved);
  const buttons = (
    <>
      {design.locked ? null : <Button variant="brand" disabled={busy || !dirty || problem !== null} onClick={submit}>Save</Button>}
      <Button onClick={() => setOpen('versions')}>Versions</Button>
      {deletable && !design.locked ? <Button onClick={() => setOpen('delete')}>Delete</Button> : null}
      <Button disabled={busy} onClick={() => go(BACK.to)}>Cancel</Button>
    </>
  );
  return (
    <SetupCard over={design.name} title={design.label} back={BACK} actions={buttons} design={design} error={error}>
      <div className="lb-form">{children}</div>
      {open === 'versions' ? <VersionsWindow design={design} onClose={() => setOpen(null)} onRestored={() => { setOpen(null); onSaved(); }} /> : null}
      {open === 'delete' ? <DeleteWindow design={design as Design} onClose={() => setOpen(null)} onDone={() => goSaved(BACK.to)} /> : null}
    </SetupCard>
  );
}

/** Settings have a screen of their own, or change only on the day of a switch. */
function Setting({ name }: { readonly name: string }) {
  const loaded = useOpenDesign<{ readonly value?: string | boolean; readonly description?: string }>({ kind: 'setting', name });
  return (
    <Opened of={loaded}>
      {(design) => (
        <SetupCard over={design.name} title={design.label} back={BACK} design={design}>
          <div className="lb-form">
            <p>{design.body.description}</p>
            {typeof design.body.value === 'boolean' ? <Checkbox label={design.label} checked={design.body.value} disabled onChange={() => undefined} /> : null}
            {typeof design.body.value === 'string' ? <Input label="Value" value={design.body.value} disabled onChange={() => undefined} /> : null}
          </div>
        </SetupCard>
      )}
    </Opened>
  );
}
