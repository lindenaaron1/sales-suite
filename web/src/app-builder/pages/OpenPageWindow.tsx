import { useId, useState } from 'react';
import { Button, Checkbox, InlineAlert, Modal, SearchInput, Spinner } from '../../ui';
import { PAGE_TYPES } from '../designs/names';
import type { Design, PageBody } from '../engine';
import { useDesigns, useMoment, usePersonName } from '../frame/context';
import { useObjectWords } from './editor/preview';

/** The utility bar of an app is kept as a page too, but it is changed with its app. */
export const isOwnPage = (d: Design<PageBody>): boolean => d.body.type in PAGE_TYPES;

export interface OpenPageWindowProps {
  readonly onClose: () => void;
  readonly onOpen: (page: Design<PageBody>, clone: boolean) => void;
}
/** "Open Page": every page, one to choose, and "Clone Selected Page". */
export function OpenPageWindow({ onClose, onOpen }: OpenPageWindowProps) {
  const pages = useDesigns<PageBody>('page');
  const group = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  const [clone, setClone] = useState(false);
  const [find, setFind] = useState('');
  const words = find.trim().toLowerCase();
  const rows = (pages.data ?? []).filter(isOwnPage).filter((p) => !words || `${p.label} ${p.name}`.toLowerCase().includes(words)).sort((a, b) => a.label.localeCompare(b.label));
  const page = rows.find((p) => p.id === chosen);
  return (
    <Modal title="Open Page" size="large" onClose={onClose} footerStart={<Checkbox label="Clone Selected Page" checked={clone} onChange={setClone} />}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!page} onClick={() => page && onOpen(page, clone)}>Open</Button></>}>
      <SearchInput label="Search pages" placeholder="Search..." value={find} onChange={setFind} />
      {pages.error ? <InlineAlert variant="error">{pages.error}</InlineAlert> : null}
      {pages.loading && !pages.data ? <Spinner /> : (
        <table className="lb-table lb-table_rows lb-table_choose">
          <thead><tr><th scope="col"><span className="slds-assistive-text">Choose</span></th>{['Label', 'API Name', 'Description', 'Page Type', 'Entity', 'Last Modified By'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{rows.map((p) => <PageRow key={p.id} page={p} group={group} chosen={p.id === chosen} onChoose={() => setChosen(p.id)} onOpen={() => onOpen(p, clone)} />)}</tbody>
        </table>
      )}
    </Modal>
  );
}

function PageRow({ page, group, chosen, onChoose, onOpen }: { readonly page: Design<PageBody>; readonly group: string; readonly chosen: boolean; readonly onChoose: () => void; readonly onOpen: () => void }) {
  const person = usePersonName();
  const moment = useMoment();
  const object = useObjectWords(page.body.sobjectType);
  return (
    <tr onClick={onChoose} onDoubleClick={onOpen} className={chosen ? 'lb-row-on' : undefined}>
      <td><input type="radio" name={group} aria-label={page.label} checked={chosen} onChange={onChoose} /></td>
      <th scope="row">{page.label}</th><td>{page.name}</td><td>{page.body.description}</td><td>{PAGE_TYPES[page.body.type]}</td><td>{object.one}</td><td>{person(page.updatedBy)}, {moment(page.updatedAt)}</td>
    </tr>
  );
}
