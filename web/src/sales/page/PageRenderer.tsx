import { useCallback, useMemo } from 'react';
import { readPage, templateNamed, type TemplateRegion, type VisibilityContext } from '../../../../packages/platform/src/page-engine/index.js';
import { cx, InlineAlert } from '../../ui';
import { useDescribe, useSession } from '../api/context';
import { useRecordEdit } from '../fields/edit';
import { EditFooter } from '../fields/EditFooter';
import { PageStencil } from '../ui/Stencil';
import { PageContext, type PageScope } from './context';
import { Items } from './Items';
import { KeptParts } from './Kept';
import { REGISTRY } from './registry';
import { sampleRecord } from './sample';
import { columnsCss, rowsOf } from './template-rows';
import type { PageEditHooks, PageRendererProps } from './types';

const NO_HOOKS: PageEditHooks = {};
const nothing = (): void => undefined;

/** Draws a page from its design: the regions of its template, with their components. */
export function PageRenderer({ resolved, mode, hooks = NO_HOOKS, onReload = nothing }: PageRendererProps) {
  const session = useSession();
  const body = useMemo(() => readPage(resolved.page.body), [resolved.page.body]);
  const object = body.type === 'RecordPage' ? (resolved.record?.object ?? body.sobjectType) : null;
  const describe = useDescribe(object);
  const made = object !== null && resolved.record === null && describe !== null;
  const record = useMemo(() => resolved.record ?? (made && describe ? sampleRecord(describe) : null), [resolved.record, made, describe]);
  const reload = useCallback(() => onReload(), [onReload]);
  const edit = useRecordEdit(resolved.record, mode === 'run', reload);
  const visibility = useMemo<VisibilityContext>(() => ({ record: record?.values ?? null, user: { role: session.user.role, values: session.user.values }, permissions: new Set(session.user.permissions), formFactor: 'Large' }), [record, session.user]);
  const scope = useMemo<PageScope>(
    () => ({ resolved, body, mode, hooks, registry: REGISTRY, object, describe, record, made, visibility, edit, reload }),
    [resolved, body, mode, hooks, object, describe, record, made, visibility, edit, reload],
  );
  const template = templateNamed(body.template.name);
  if (object !== null && (!describe || !record)) return <PageStencil />;
  if (!template) return <InlineAlert variant="error">This page uses a template that does not exist: {body.template.name}.</InlineAlert>;
  return (
    <PageContext.Provider value={scope}>
      <KeptParts record={record?.id ?? null}>
        <div className={cx('dl-page', `dl-page_${body.type}`, mode === 'edit' && 'dl-page_edit')}>
          {rowsOf(template.regions).map((row) => <Row key={row.left[0]![0]!.name} {...row} />)}
        </div>
      </KeptParts>
      {mode === 'run' && edit.active && <EditFooter edit={edit} />}
    </PageContext.Provider>
  );
}

function Row({ left, side }: { readonly left: readonly (readonly TemplateRegion[])[]; readonly side: TemplateRegion | null }) {
  const rows = left.map((row) => (
    <div key={row[0]!.name} className="dl-row" style={{ gridTemplateColumns: columnsCss(row.map((r) => r.columns)) }}>{row.map((r) => <Region key={r.name} region={r} />)}</div>
  ));
  if (!side) return <>{rows}</>;
  return <div className="dl-row" style={{ gridTemplateColumns: columnsCss([12 - side.columns, side.columns]) }}><div className="dl-stack">{rows}</div><Region region={side} /></div>;
}

const Region = ({ region }: { readonly region: TemplateRegion }) => (
  <div className={cx('dl-region', region.look === 'group' && 'slds-card dl-region_group')} data-region={region.name}><Items name={region.name} label={region.label} kind="region" /></div>
);
