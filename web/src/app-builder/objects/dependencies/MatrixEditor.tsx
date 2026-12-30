import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Button } from '../../../ui';
import type { FieldDef } from '../../engine';
import { controllingValues, dependentValues, isIncluded, withCells, type Cell, type Matrix } from './model';

interface MatrixEditorProps {
  readonly controlling: FieldDef;
  readonly dependent: FieldDef;
  readonly matrix: Matrix;
  readonly disabled?: boolean;
  readonly onChange: (matrix: Matrix) => void;
}

const keyOf = (c: Cell): string => JSON.stringify([c.controlling, c.dependent]);

/** The matrix: a column for each controlling value with every value of the dependent field under it. Included values are highlighted. */
export function MatrixEditor({ controlling, dependent, matrix, disabled = false, onChange }: MatrixEditorProps) {
  const [marked, setMarked] = useState<readonly Cell[]>([]);
  const [last, setLast] = useState<Cell | null>(null);
  const columns = controllingValues(controlling);
  const rows = dependentValues(dependent);
  const isMarked = (cell: Cell): boolean => marked.some((m) => keyOf(m) === keyOf(cell));
  const toggle = (cell: Cell): void => { if (!disabled) onChange(withCells(matrix, [cell], !isIncluded(matrix, cell.controlling, cell.dependent))); };

  const mark = (e: MouseEvent, cell: Cell): void => {
    if (e.shiftKey && last?.controlling === cell.controlling) {
      const [from, to] = [last, cell].map((c) => rows.findIndex((r) => r.value === c.dependent)).sort((a, b) => a - b) as [number, number];
      setMarked(rows.slice(from, to + 1).map((r) => ({ controlling: cell.controlling, dependent: r.value })));
      return;
    }
    setLast(cell);
    setMarked(!(e.ctrlKey || e.metaKey) ? [cell] : isMarked(cell) ? marked.filter((m) => keyOf(m) !== keyOf(cell)) : [...marked, cell]);
  };
  const onKey = (e: KeyboardEvent, cell: Cell): void => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    toggle(cell);
  };
  const buttons = (
    <div className="ob-buttons">
      <Button disabled={disabled || marked.length === 0} onClick={() => onChange(withCells(matrix, marked, true))}>Include Values</Button>
      <Button disabled={disabled || marked.length === 0} onClick={() => onChange(withCells(matrix, marked, false))}>Exclude Values</Button>
    </div>
  );
  return (
    <section aria-label="Values">
      <h3 className="ob-bar">Instructions</h3>
      <ol className="ob-criteria">
        <li>Select a value and use "Include Values" or "Exclude Values" to say whether it is offered for the controlling value above it. With SHIFT you select a range of adjacent values in one column, with CTRL several values that are not adjacent.</li>
        <li>Double-click a value, or press Enter on it, to include or exclude just that one.</li>
      </ol>
      {buttons}
      <div className="ob-matrix">
        <table aria-label={`${dependent.label} by ${controlling.label}`}>
          <thead><tr>{columns.map((c) => <th key={c.value} scope="col"><span className="slds-assistive-text">{controlling.label}: </span>{c.label}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.value}>{columns.map((c) => {
              const cell = { controlling: c.value, dependent: r.value };
              return (
                <td key={c.value}>
                  <button type="button" className={`ob-matrix-cell${isMarked(cell) ? ' is-marked' : ''}`} aria-pressed={isIncluded(matrix, c.value, r.value)} aria-label={`${r.label} for ${c.label}${isMarked(cell) ? ', selected' : ''}`}
                    onClick={(e) => mark(e, cell)} onDoubleClick={() => toggle(cell)} onKeyDown={(e) => onKey(e, cell)}>{r.label}</button>
                </td>
              );
            })}</tr>
          ))}</tbody>
        </table>
      </div>
      {buttons}
    </section>
  );
}
