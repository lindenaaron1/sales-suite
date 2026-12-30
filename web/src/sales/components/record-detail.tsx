import { useEffect } from 'react';
import { layoutSections, type LayoutBody, type LayoutSection } from '../../../../packages/platform/src/page-engine/index.js';
import { Card, InlineAlert, Section } from '../../ui';
import { requiredParts, useFolded } from '../fields/LayoutForm';
import { PageField } from '../fields/PageField';
import { usePage } from '../page/context';
import type { DrawnComponent } from '../page/types';

/** Record Detail: the sections of the page layout, each open when the page opens. */
function RecordDetail() {
  const page = usePage();
  const { describe, record, edit, resolved } = page;
  const sections = layoutSections(resolved.layout?.body as unknown as LayoutBody | undefined);
  const [closed, fold] = useFolded();
  const requiredKey = sections.flatMap((s) => s.columns.flat()).filter((i) => i.behavior === 'required' && i.field).map((i) => i.field).join(',');
  const { require } = edit;
  useEffect(() => {
    if (!describe) return undefined;
    return require(requiredKey.split(',').flatMap((name) => requiredParts(describe, name, false)));
  }, [describe, requiredKey, require]);
  if (!describe || !record) return null;
  if (!sections.length) return page.mode === 'edit' ? <Card title="Record Detail"><InlineAlert>This object has no page layout yet.</InlineAlert></Card> : null;
  return (
    <Card flush className="dl-detail">
      {sections.map((s, i) => {
        const key = `${i}-${s.label}`;
        const heading = edit.active ? s.headingOnEdit : s.headingOnDetail;
        const fields = <DetailColumns section={s} />;
        return <div key={key} className="dl-detail-section">{heading ? <Section title={s.label} open={!closed.has(key)} onToggle={(open) => fold(key, open)}>{fields}</Section> : fields}</div>;
      })}
    </Card>
  );
}

function DetailColumns({ section }: { readonly section: LayoutSection }) {
  const { describe, record, edit } = usePage();
  if (!describe || !record) return null;
  const field = (item: LayoutSection['columns'][number][number], key: string) => (
    item.field ? <PageField key={key} describe={describe} record={record} path={item.field} edit={edit} required={item.behavior === 'required'} readOnly={item.behavior === 'readonly'} /> : <div key={key} className="dl-blank" aria-hidden="true" />
  );
  const [first = [], second = []] = section.columns;
  if (section.columns.length > 1 && section.tabOrder === 'leftRight') {
    // Left to right: the Tab key goes along each row, so the page holds the fields row by row.
    const rows = Math.max(first.length, second.length);
    return <div className="dl-columns dl-columns_2">{Array.from({ length: rows }, (_, r) => [first[r], second[r]].map((item, c) => (item ? field(item, `${r}-${c}`) : <div key={`${r}-${c}`} />)))}</div>;
  }
  return (
    <div className={section.columns.length > 1 ? 'dl-columns dl-columns_2' : 'dl-columns'}>
      {section.columns.map((column, c) => <div key={c} className="dl-column">{column.map((item, r) => field(item, `${c}-${r}`))}</div>)}
    </div>
  );
}

export const RECORD_DETAIL: DrawnComponent = { name: 'force:detailPanel', draw: RecordDetail };
