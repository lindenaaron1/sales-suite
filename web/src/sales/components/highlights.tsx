import { useLayoutEffect, useState } from 'react';
import type { ActionView, DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { ComponentInstance } from '../../../../packages/platform/src/contracts.js';
import {
  flagOf, headerActions, highlightFields, isVisible, itemsOf, numberOf, property, textOf, type CompactLayoutBody, type LayoutBody, type VisibilityContext,
} from '../../../../packages/platform/src/page-engine/index.js';
import { ActionBar, Button, cx, iconOr, RecordHeader, type HighlightField } from '../../ui';
import { mayPress } from '../../lib/rights';
import { fieldNamed, useAllowed, useObject } from '../api/context';
import { FieldValue, PathValue } from '../fields/FieldValue';
import { labelOf, typeOf } from '../fields/kinds';
import { usePage } from '../page/context';
import { FieldItems } from '../page/Items';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { useActions } from '../record/actions';
import { hasOwner, useMayGive } from '../record/give';
import { FollowButton } from './follow';

/** The buttons of a page's header: the ones chosen in the Builder, each with its own rule, or else those of the page layout. */
export function actionsOf(object: string | null, component: ComponentInstance, actions: readonly ActionView[], layout: LayoutBody | null, context: VisibilityContext | null): readonly ActionView[] {
  const chosen = flagOf(component, 'enableActionsConfiguration') || (component.componentName === 'record_flexipage:dynamicHighlights' && property(component, 'actionNames') !== undefined);
  const names = chosen
    ? itemsOf(component, 'actionNames').filter((i) => context === null || isVisible(i.visibilityRule, context)).map((i) => i.value)
    : headerActions(object, layout);
  return [...new Set(names)].flatMap((name) => actions.find((a) => a.name === name) ?? []);
}

/** Where the header is narrow, more of the buttons stand in the menu. A record in Split View has less room still. */
function useMostButtons(): readonly [number, (header: HTMLElement | null) => void] {
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const [most, setMost] = useState(10);
  useLayoutEffect(() => {
    if (!header) return undefined;
    const count = (): void => setMost(header.clientWidth <= 760 ? 3 : header.clientWidth <= 1230 ? 4 : 10);
    count();
    const watch = new ResizeObserver(count);
    watch.observe(header);
    return () => watch.disconnect();
  }, [header]);
  return [most, setHeader];
}

function useHeader(component: ComponentInstance) {
  const page = usePage();
  const [most, measure] = useMostButtons();
  const { run, owner } = useActions();
  const allowed = useAllowed();
  const mayGive = useMayGive();
  const object = useObject(page.object);
  const { record, resolved, visibility, mode, made } = page;
  if (!record || !object) return null;
  const follows = object.trackFeed === true && !flagOf(component, 'hideChatterActions');
  const actions = actionsOf(page.object, component, resolved.actions, resolved.layout?.body as unknown as LayoutBody | null, mode === 'edit' ? null : visibility)
    .filter((a) => mode === 'edit' || ((record.access.delete || a.name !== 'Delete') && mayPress(allowed, a, record.object, record.access)));
  const give = mode === 'run' && !made && hasOwner(page.describe) && mayGive(record);
  // A task's "Mark Complete" stands before the joined buttons, as Follow does on other records.
  const complete = actions.find((a) => a.name === 'CompleteTask');
  const done = record.values['IsClosed'] === true;
  return {
    page, object, record, measure, 
    bar: (follows || give || actions.length > 0) && (
      <>
        {follows && <FollowButton recordId={mode === 'edit' || made ? null : record.id} />}
        {complete && <Button icon="utility:check" variant={done ? 'brand' : 'neutral'} aria-pressed={done} onClick={() => run(complete, { object: record.object, ids: [record.id], record })}>{done ? 'Completed' : complete.label}</Button>}
        <ActionBar label={`${object.label} actions`} visible={Math.min(numberOf(component, 'numVisibleActions') || 3, most)}
          actions={[
            ...actions.filter((a) => a !== complete).map((a) => ({ id: a.name, label: a.label, onSelect: () => run(a, { object: record.object, ids: [record.id], record }) })),
            ...(give ? [{ id: 'team-owner', label: 'Change Owner', onSelect: () => owner(record.object, [record.id]) }] : []),
          ]} />
      </>
    ),
  };
}

export function headerField(describe: DescribeView, record: RecordView, path: string): HighlightField | null {
  const field = fieldNamed(describe, path);
  if (!field) return record.display[path] === undefined ? null : { id: path, label: labelOf(describe, path), value: <PathValue record={record} path={path} /> };
  return { id: path, label: field.label, value: <FieldValue field={field} record={record} short={typeOf(field) !== 'address'} /> };
}

function HighlightsPanel({ component }: ComponentProps) {
  const header = useHeader(component);
  const open = !flagOf(component, 'collapsed');
  if (!header) return null;
  const { page: { describe, resolved }, object, record, measure, bar } = header;
  // The first field of the compact layout is the title: a lead's is its company.
  const [first, ...rest] = (resolved.compactLayout?.body as unknown as CompactLayoutBody | undefined)?.fields ?? [object.nameField];
  // The title and six more are shown; the layout may hold up to ten.
  const fields = open && describe ? rest.slice(0, 6).flatMap((path) => headerField(describe, record, path) ?? []) : [];
  return (
    <div ref={measure} className={cx('dl-highlights', !open && 'dl-highlights_slim')}>
      <RecordHeader icon={iconOr(object.icon)} objectLabel={object.label} title={(first && record.display[first]) || (record.display[object.nameField] ?? '')} fields={fields} actions={bar} />
    </div>
  );
}

function DynamicHighlights({ component }: ComponentProps) {
  const header = useHeader(component);
  if (!header) return null;
  const { page: { body, describe, mode }, object, record, measure, bar } = header;
  if (!describe) return null;
  const { primary, secondary } = highlightFields(body, component);
  const title = record.display[primary?.field || object.nameField] ?? record.display[object.nameField] ?? '';
  const labelFor = (path: string): string => labelOf(describe, path);
  if (mode === 'run') {
    const fields = secondary.filter((s) => isVisible(s.visibilityRule, header.page.visibility)).flatMap((s) => (s.field ? headerField(describe, record, s.field) ?? [] : []));
    return <div ref={measure} className="dl-highlights"><RecordHeader icon={iconOr(object.icon)} objectLabel={object.label} title={title} fields={fields} actions={bar} /></div>;
  }
  const facet = (name: string, label: string, spots: typeof secondary) => (textOf(component, name) ? (
    <FieldItems name={textOf(component, name)} label={label} owner={component} spots={spots} labelOf={labelFor}
      draw={(s) => <div className="dl-highlight-spot"><span className="slds-text-title">{labelFor(s.field)}</span><div>{headerField(describe, record, s.field)?.value ?? ''}</div></div>} />
  ) : null);
  return (
    <div ref={measure} className="dl-highlights">
      <div inert><RecordHeader icon={iconOr(object.icon)} objectLabel={object.label} title={title} actions={bar} /></div>
      <div className="dl-highlight-edit">{facet('primaryField', 'Primary Field', primary ? [primary] : [])}{facet('secondaryFields', 'Fields', secondary)}</div>
    </div>
  );
}

export const HIGHLIGHTS: readonly DrawnComponent[] = [
  { name: 'force:highlightsPanel', draw: HighlightsPanel },
  { name: 'record_flexipage:dynamicHighlights', draw: DynamicHighlights, holds: true },
];
