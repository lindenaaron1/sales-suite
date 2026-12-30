import { useState, type ReactNode } from 'react';
import { Button, ConfirmModal, InlineAlert, Input, Modal, Spinner, useToast } from '../../ui';
import type { DesignUse } from '../api/client';
import type { Design } from '../engine';
import { useApi, useFormApi, useLoad, useMoment, usePersonName } from '../frame/context';
import { useAskToClose, useDiffers, useGo } from '../frame/leave';
import { apiNameFrom, apiNameProblem, KINDS, objectOf, openPath, partName } from './names';
import { useNeeds } from './needs';
import { useRequest } from './request';
import { TakeOut, type Taking } from './TakeOut';

export { useRequest } from './request';

type Named = Pick<Design, 'kind' | 'name' | 'label'>;

export interface NameFieldsProps {
  readonly label: string;
  readonly name: string;
  /** The API name follows the label until someone types in it. */
  readonly onChange: (next: { readonly label: string; readonly name: string }) => void;
  readonly showProblems: boolean;
  readonly nameLabel?: string;
  readonly labelLabel?: string;
  readonly nameLocked?: string | null;
  /** Off where other fields come first: a page would open scrolled down to the label. */
  readonly autoFocus?: boolean;
}
/** The pair every "New" window starts with. */
export function NameFields({ label, name, onChange, showProblems, nameLabel = 'API Name', labelLabel = 'Label', nameLocked, autoFocus = true }: NameFieldsProps) {
  const [own, setOwn] = useState(name !== '' && name !== apiNameFrom(label));
  return (
    <>
      <Input label={labelLabel} required value={label} maxLength={80} autoFocus={autoFocus} error={showProblems && !label.trim() ? 'Complete this field.' : null} onChange={(v) => onChange({ label: v, name: own || nameLocked ? name : apiNameFrom(v) })} />
      <Input label={nameLabel} required value={name} maxLength={80} disabled={Boolean(nameLocked)} hint={nameLocked ?? undefined} error={showProblems ? apiNameProblem(name) : null} helpText="The name that formulas, automations and other designs use." onChange={(v) => { setOwn(v !== ''); onChange({ label, name: v }); }} />
    </>
  );
}

interface WindowProps<D extends Named = Named> {
  readonly design: D;
  readonly onClose: () => void;
  /** After the server agreed. */
  readonly onDone: (changed: Design | null) => void;
}
interface NamingProps extends WindowProps {
  /** What is wrong with a label besides being empty. */
  readonly problemOf?: (label: string) => string | null;
  /** Other words over the two boxes. */
  readonly words?: { readonly label: string; readonly name: string };
}

const withObject = (design: Named, name: string): string => { const object = objectOf(design.name); return object ? `${object}.${name}` : name; };

interface NamingFormProps extends Pick<NameFieldsProps, 'label' | 'name' | 'onChange'>, Pick<NamingProps, 'words'> { readonly tried: boolean; readonly error: string | null; readonly problem: string | null }
function NamingForm({ tried, error, problem, words, ...names }: NamingFormProps) {
  const wrong = error ?? (tried ? problem : null);
  return <div className="lb-form">{wrong ? <InlineAlert variant="error">{wrong}</InlineAlert> : null}<NameFields {...names} labelLabel={words?.label} nameLabel={words?.name} showProblems={tried} /></div>;
}

export function CloneWindow({ design, problemOf, words, onClose, onDone }: NamingProps) {
  const api = useFormApi();
  const toast = useToast();
  const [to, setTo] = useState({ label: `Copy of ${design.label}`.slice(0, 80), name: apiNameFrom(`Copy of ${partName(design.name)}`) });
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useRequest();
  const kind = KINDS[design.kind].one;
  const problem = problemOf?.(to.label) ?? null;
  const save = (): void => {
    setTried(true);
    if (!to.label.trim() || problem || apiNameProblem(to.name)) return;
    void run(async () => {
      const made = await api.clone(design, { label: to.label.trim(), name: withObject(design, to.name) });
      toast({ variant: 'success', title: `${kind} "${made.label}" was created.` });
      onDone(made);
    });
  };
  const { close } = useAskToClose(useDiffers(to), onClose);
  return (
    <Modal title={`Clone ${kind}`} onClose={close} requiredNote footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save</Button></>}>
      <NamingForm {...to} words={words} onChange={setTo} tried={tried} error={error} problem={problem} />
    </Modal>
  );
}

export function RenameWindow({ design, problemOf, words, onClose, onDone }: NamingProps) {
  const api = useApi();
  const toast = useToast();
  const [to, setTo] = useState({ label: design.label, name: partName(design.name) });
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useRequest();
  const kind = KINDS[design.kind].one;
  const problem = problemOf?.(to.label) ?? null;
  const save = (): void => {
    setTried(true);
    const newName = to.name !== partName(design.name);
    if (!to.label.trim() || problem || (newName && apiNameProblem(to.name))) return;
    void run(async () => {
      const made = await api.rename(design, { label: to.label.trim(), ...(newName && { name: withObject(design, to.name) }) });
      toast({ variant: 'success', title: `${kind} "${made.label}" was saved.` });
      onDone(made);
    });
  };
  const { close } = useAskToClose(useDiffers(to), onClose);
  return (
    <Modal title={`Rename ${kind}`} onClose={close} requiredNote footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save</Button></>}>
      <NamingForm {...to} words={words} onChange={setTo} tried={tried} error={error} problem={problem} />
    </Modal>
  );
}

/** Where a design is used, each a link to the place in the Builder, and with `taking` a button that takes it out there. */
export function UsesList({ uses, onLeave, taking }: { readonly uses: readonly DesignUse[]; readonly onLeave?: () => void; readonly taking?: Taking }) {
  const go = useGo();
  return (
    <ul className="lb-uses">
      {uses.map((u, i) => {
        // Without a name it is something this person may not open, and its label says only that.
        const path = u.name ? openPath(u) : null;
        const words = u.label ?? partName(u.name);
        return (
          <li key={`${u.kind} ${u.name || i}`}>
            {u.name ? <><span className="lb-weak">{KINDS[u.kind].one}</span>{' '}</> : null}
            {path ? <a href={path} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); onLeave?.(); go(path); }}>{words}</a> : words}
            {u.places?.length ? <span className="lb-weak"> ({u.places.join('; ')})</span> : null}
            {taking ? <TakeOut use={u} taking={taking} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Asks first where the design is used: something in use can't go, and the window says what to change. */
export function DeleteWindow({ design, onClose, onDone }: WindowProps) {
  const api = useApi();
  const toast = useToast();
  const uses = useLoad(`uses ${design.kind} ${design.name}`, () => api.uses(design));
  const { busy, error, run } = useRequest();
  const kind = KINDS[design.kind].one;
  if (uses.data?.length) {
    return (
      <Modal title={`Delete ${kind}`} onClose={onClose} footer={<Button variant="brand" onClick={onClose}>OK</Button>}>
        <InlineAlert variant="warning">{/Folder$/.test(design.kind) ? <>The folder "{design.label}" can't be deleted while something is in it. Move or delete these first:</> : <>"{design.label}" is used, so it can't be deleted. Remove it first from:</>}</InlineAlert>
        <UsesList uses={uses.data} onLeave={onClose} taking={{ target: design, onTaken: uses.reload }} />
      </Modal>
    );
  }
  const remove = (): void => void run(async () => {
    await api.remove(design);
    toast({ variant: 'success', title: `${kind} "${design.label}" was deleted.`, message: 'It stays in the bin for 15 days.' });
    onDone(null);
  });
  return (
    <ConfirmModal title={`Delete ${kind}`} confirmLabel="Delete" busy={busy || uses.loading || uses.error !== null} onCancel={onClose} onConfirm={remove}>
      {uses.loading ? <Spinner size="small" label="Looking where it is used" /> : null}
      {uses.error ?? error ? <InlineAlert variant="error">{uses.error ?? error}</InlineAlert> : null}
      <p>Are you sure you want to delete "{design.label}"? It stays in the bin for 15 days, and you can bring it back from there.</p>
    </ConfirmModal>
  );
}

export interface VersionsWindowProps {
  readonly design: Pick<Design, 'kind' | 'name' | 'label' | 'version' | 'activeVersion' | 'locked'>;
  readonly onClose: () => void;
  readonly onRestored: (design: Design) => void;
  /** For a look at an old version before it is restored. */
  readonly onView?: (version: number) => void;
}
/** Every saved version, the newest first, with Restore. */
export function VersionsWindow({ design, onClose, onRestored, onView }: VersionsWindowProps) {
  const api = useApi();
  const toast = useToast();
  const person = usePersonName();
  const moment = useMoment();
  const versions = useLoad(`versions ${design.kind} ${design.name} ${design.version}`, () => api.versions(design));
  const [asked, setAsked] = useState<number | null>(null);
  const { busy, error, run } = useRequest();
  const { guard, question } = useNeeds('Restore Anyway');
  const restore = (version: number): void => void run(async () => {
    const back = await guard((confirmed) => api.restore(design, version, confirmed));
    if (!back) return;
    toast({ variant: 'success', title: `Version ${version} of "${design.label}" was restored.`, message: back.note });
    onRestored(back);
  });
  const mark = (version: number): ReactNode => [version === design.version ? 'Current' : null, version === design.activeVersion ? 'Active' : null].filter(Boolean).join(', ');
  return (
    <Modal title={`Versions of ${design.label}`} size="medium" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {versions.error ?? error ? <InlineAlert variant="error">{versions.error ?? error}</InlineAlert> : null}
      {asked !== null ? (
        <InlineAlert variant="warning">
          Restoring version {asked} saves it as a new version. The versions in between stay here. <Button variant="base" disabled={busy} onClick={() => restore(asked)}>Restore version {asked}</Button>{' '}<Button variant="base" onClick={() => setAsked(null)}>Cancel</Button>
        </InlineAlert>
      ) : null}
      {versions.data ? (
        <table className="lb-table lb-versions">
          <thead><tr><th scope="col">Version</th><th scope="col">Saved</th><th scope="col">By</th><th scope="col">What changed</th><th scope="col"><span className="slds-assistive-text">Actions</span></th></tr></thead>
          <tbody>
            {[...versions.data].sort((a, b) => b.version - a.version).map((v) => (
              <tr key={v.version}>
                <th scope="row">{v.version} <span className="lb-weak">{mark(v.version)}</span></th><td>{moment(v.savedAt)}</td><td>{person(v.savedBy)}</td><td>{v.summary}</td>
                <td>
                  <div className="lb-table-actions">
                    {onView && v.version !== design.version ? <Button variant="base" onClick={() => onView(v.version)}>View</Button> : null}
                    {v.version !== design.version && !design.locked ? <Button variant="base" onClick={() => setAsked(v.version)}>Restore</Button> : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : versions.loading ? <Spinner /> : null}
      {question}
    </Modal>
  );
}

/** Why a design opens read-only. */
export function LockedNotice({ design }: { readonly design: Pick<Design, 'label' | 'lockReason'> }) {
  return <InlineAlert variant="info"><strong>"{design.label}" is locked, so you can look at it but not change it.</strong> {design.lockReason ?? "It belongs to the program and can't be changed."}</InlineAlert>;
}
