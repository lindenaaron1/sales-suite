import { useState } from 'react';
import { Button, Checkbox, Combobox, DualListbox, FileDrop, Icon, ICON_NAMES, InlineAlert, Input, RadioGroup, Textarea } from '../../ui';
import { apiNameProblem } from '../designs/names';
import { buttonText, GLOBAL_ACTIONS, globalActionsOf, HOME_TARGET } from '../engine';
import { useSession } from '../frame/context';
import { appIcon, HEX } from '../../shell/app-look';
import { AppMark } from '../../shell/Rail';
import type { AppBody } from './body';
import { pagesFor, type AppDraft, type AppSources } from './draft';
import { smallPicture } from './picture';

export interface PanelProps {
  readonly draft: AppDraft;
  readonly onChange: (next: AppDraft) => void;
  readonly sources: AppSources;
  readonly readOnly: boolean;
  readonly tried: boolean;
}
const Title = ({ children, text }: { readonly children: string; readonly text?: string }) => <><h2 className="lb-title">{children}</h2>{text ? <p className="lb-app-intro">{text}</p> : null}</>;
const put = ({ draft, onChange }: PanelProps, body: Partial<AppBody>): void => onChange({ ...draft, body: { ...draft.body, ...body } });

const USUAL_COLOR = '#0070D2';

export function AppDetails(props: PanelProps) {
  const { draft, onChange, readOnly, tried } = props;
  const { body, label } = draft;
  const brand = body.brand ?? {};
  const hex = brand.headerColor ?? '';
  const [problem, setProblem] = useState<string | null>(null);
  const setBrand = (next: Partial<NonNullable<AppBody['brand']>>): void => put(props, { brand: { ...brand, ...next } });
  const color = (value: string): void => setBrand({ headerColor: value.trim() || null });
  const picture = (file: File | undefined): void => {
    if (file) smallPicture(file).then((logo) => { setProblem(null); setBrand({ logo }); }, () => setProblem('This file could not be read as a picture. Use a JPG, PNG or GIF file.'));
  };
  return (
    <>
      <Title text="Give your app a name and a description. Choose the icon and the color it has in the strip at the left.">App Details &amp; Branding</Title>
      <div className="lb-columns">
        <div className="lb-form">
          <h3 className="lb-heading">App Details</h3>
          <Input label="App Name" required disabled={readOnly} value={label} maxLength={40} helpText="The name in the strip at the left, in the header and in the App Launcher." error={tried && !label.trim() ? 'Complete this field.' : null} onChange={(v) => onChange({ ...draft, label: v })} />
          <Input label="API Name" required disabled={readOnly} value={draft.name} maxLength={80} helpText="The name that page assignments and other designs use." error={tried ? apiNameProblem(draft.name) : null} onChange={(v) => onChange({ ...draft, name: v })} />
          <Textarea label="Description" disabled={readOnly} rows={3} maxLength={255} value={body.description ?? ''} onChange={(v) => put(props, { description: v || null })} />
        </div>
        <div className="lb-form">
          <h3 className="lb-heading">Header</h3>
          <div>
            <span className="slds-form-element__label">Image</span>
            {brand.logo ? <div className="lb-chosen-field"><img src={brand.logo} alt="" className="lb-app-logo" />{readOnly ? null : <Button onClick={() => setBrand({ logo: null })}>Remove</Button>}</div> : readOnly ? <p className="lb-weak">None</p> : <FileDrop label="Upload" accept=".png,.jpg,.jpeg,.gif" onFiles={([file]) => picture(file)} />}
            {problem ? <InlineAlert variant="error">{problem}</InlineAlert> : null}
          </div>
          <div className="lb-color">
            <Input label="Primary Color Hex Value" disabled={readOnly} value={hex} placeholder={USUAL_COLOR} maxLength={7} error={hex && !HEX.test(hex) ? 'Enter a color such as #0070D2.' : null} onChange={color} />
            <input type="color" aria-label="Choose the primary color" disabled={readOnly} value={HEX.test(hex) ? hex : USUAL_COLOR} onChange={(e) => color(e.target.value.toUpperCase())} />
          </div>
          <Checkbox label="Use this image and color in the app's header" disabled={readOnly} checked={brand.shouldOverrideOrgTheme ?? false} onChange={(v) => setBrand({ shouldOverrideOrgTheme: v })} />
        </div>
      </div>
      <StripLook {...props} />
    </>
  );
}

const STRIP_ICONS = ICON_NAMES.utility.map((name) => ({ value: `utility:${name}`, label: name.replaceAll('_', ' '), icon: `utility:${name}` as const }));
const STRIP_COLORS = ['#0B5CAB', '#3A49DA', '#7526E3', '#B60554', '#BA0517', '#A96404', '#396547', '#0B827C', '#5C5C5C'];
/** The app in the strip at the left: an icon, or the first letters of its name, on a color. */
function StripLook(props: PanelProps) {
  const { draft: { body, label }, readOnly } = props;
  const color = body.color ?? '';
  const setColor = (value: string): void => put(props, { color: value.trim().toUpperCase() || null });
  return (
    <section className="lb-strip-look" aria-label="In the strip at the left">
      <h3 className="lb-heading">In the Strip at the Left</h3>
      <div className="lb-columns">
        <div className="lb-form">
          <Combobox label="Icon" searchable noneOption="The first letters of the name" placeholder="The first letters of the name" disabled={readOnly} options={STRIP_ICONS} value={appIcon(body.icon)} onChange={(icon) => put(props, { icon })} />
          <div className="lb-color">
            <Input label="Icon Color" disabled={readOnly} value={color} placeholder="No color" maxLength={7} error={color && !HEX.test(color) ? 'Enter a color such as #0B5CAB.' : null} onChange={setColor} />
            <input type="color" aria-label="Choose the icon color" disabled={readOnly} value={HEX.test(color) ? color : USUAL_COLOR} onChange={(e) => setColor(e.target.value)} />
          </div>
          <div className="lb-swatches" role="group" aria-label="Colors">
            {STRIP_COLORS.map((c) => <button key={c} type="button" disabled={readOnly} aria-label={c} aria-pressed={c === color} style={{ background: c }} onClick={() => setColor(c)}>{c === color ? <Icon name="utility:check" size="xx-small" variant="inverse" /> : null}</button>)}
          </div>
        </div>
        <div><span className="slds-form-element__label">Preview</span><div className="lb-strip-preview"><span className="sf-rail-item"><AppMark label={label} icon={body.icon} color={body.color} /><span className="sf-rail-label">{label}</span></span></div></div>
      </div>
    </section>
  );
}

export function AppOptions(props: PanelProps) {
  const { draft: { body }, readOnly } = props;
  return (
    <>
      <Title>App Options</Title>
      <div className="lb-form lb-narrow">
        <h3 className="lb-heading">Navigation and Form Factor</h3>
        <p>The app shows its items in a navigation bar at the top of the page.</p>
        <RadioGroup label="Navigation Style" required disabled={readOnly} value="Standard" options={[{ value: 'Standard', label: 'Standard navigation' }]} onChange={() => put(props, { navType: 'Standard' })} />
        <RadioGroup label="Supported Form Factors" required disabled={readOnly} value="Large" options={[{ value: 'Large', label: 'Desktop' }]} onChange={() => put(props, { formFactors: ['Large'] })} />
        <h3 className="lb-heading">App Personalization Settings</h3>
        <Checkbox label="Keep the navigation bar as it is set here: no own changes to it" disabled={readOnly} checked={body.isNavPersonalizationDisabled ?? false} onChange={(v) => put(props, { isNavPersonalizationDisabled: v })} />
        <Checkbox label="Don't open temporary tabs for items that are not in this app" disabled={readOnly} checked={body.isNavAutoTempTabsDisabled ?? false} onChange={(v) => put(props, { isNavAutoTempTabsDisabled: v })} />
      </div>
    </>
  );
}

export function NavigationItems(props: PanelProps) {
  const { draft: { body }, sources, readOnly } = props;
  const options = [...sources.tabs].sort((a, b) => a.label.localeCompare(b.label)).map((t) => ({ value: t.name, label: t.label }));
  return (
    <>
      <Title text="Choose the items to include in the app, and arrange the order in which they appear. The navigation bar of the app itself can add and move items too.">Navigation Items</Title>
      <DualListbox label="Navigation Items" hideLabel disabled={readOnly} options={options} value={body.tabs} onChange={(tabs) => put(props, { tabs })} availableLabel="Available Items" selectedLabel="Selected Items" rows={14} />
    </>
  );
}

/** The "+" menu of the header. The name and the fields of each come from its own action. */
export function GlobalActions(props: PanelProps) {
  const { draft: { body }, readOnly } = props;
  const { actionNames, labels } = useSession();
  const options = GLOBAL_ACTIONS.map((a) => ({ value: a.name, label: actionNames?.[a.name] ?? buttonText(labels, a.name) ?? a.label }));
  return (
    <>
      <Title text="Choose what the + menu at the top of the app offers, and in which order. To change the name of an action or the fields its window asks for, open the action on its object: tasks, events, contacts or opportunities. The name of Email is under Texts.">Global Actions</Title>
      <DualListbox label="Global Actions" hideLabel disabled={readOnly} options={options} value={globalActionsOf(body).map((a) => a.name)} onChange={(globalActions) => put(props, { globalActions })} availableLabel="Available Actions" selectedLabel="Selected Actions" rows={8} />
    </>
  );
}

const USUAL = 'usual page';
export function PageAssignments({ draft, onChange, sources: { allPages, assignments }, readOnly }: PanelProps) {
  const { objects } = useSession();
  const targets = [{ name: HOME_TARGET, label: 'Home' }, ...objects.filter((o) => pagesFor(o.name, allPages).length > 0).map((o) => ({ name: o.name, label: o.label })).sort((a, b) => a.label.localeCompare(b.label))];
  const set = (target: string, page: string | null): void => {
    const { [target]: _, ...others } = draft.pages;
    onChange({ ...draft, pages: page && page !== USUAL ? { ...others, [target]: page } : others });
  };
  return (
    <>
      <Title text="Choose the page that opens in this app for each kind of record. It wins over the usual page of the object.">Page Assignments</Title>
      <div className="lb-form lb-narrow">
        {targets.map(({ name, label }) => {
          const org = assignments.find((a) => !a.body.app && a.body.pageOrSobjectType === name)?.body.page;
          const options = [{ value: USUAL, label: `Usual page (${allPages.find((p) => p.name === org)?.label ?? 'the standard page'})` }, ...pagesFor(name, allPages).map((p) => ({ value: p.name, label: p.label }))];
          return <Combobox key={name} label={label} disabled={readOnly} options={options} value={draft.pages[name] ?? USUAL} onChange={(v) => set(name, v)} />;
        })}
        <p className="lb-weak">An object is listed here once it has a record page of its own under Pages.</p>
      </div>
    </>
  );
}
