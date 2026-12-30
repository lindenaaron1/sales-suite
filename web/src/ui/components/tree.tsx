import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { TypedWord, isLetterKey, typeAhead } from '../core/keys';
import { ButtonGlyph } from '../icons/Icon';

export interface TreeNode { readonly id: string; readonly label: string; readonly meta?: string; readonly after?: ReactNode; readonly children?: readonly TreeNode[]; readonly disabled?: boolean }
export interface TreeProps {
  readonly nodes: readonly TreeNode[];
  readonly label: string;
  readonly expanded: readonly string[];
  readonly onExpandedChange: (ids: string[]) => void;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
  readonly hideTitle?: boolean;
}

interface Row { readonly node: TreeNode; readonly level: number; readonly parent: string | null }
/** The rows on the screen, top to bottom. */
export function visibleRows(nodes: readonly TreeNode[], expanded: ReadonlySet<string>, level = 1, parent: string | null = null): Row[] {
  return nodes.flatMap((node) => [{ node, level, parent }, ...(node.children && expanded.has(node.id) ? visibleRows(node.children, expanded, level + 1, node.id) : [])]);
}

export function Tree({ nodes, label, expanded, onExpandedChange, selected, onSelect, hideTitle }: TreeProps) {
  const open = useMemo(() => new Set(expanded), [expanded]);
  const rows = useMemo(() => visibleRows(nodes, open), [nodes, open]);
  const refs = useRef(new Map<string, HTMLLIElement | null>());
  const word = useRef(new TypedWord());
  const [focus, setFocus] = useState<string | null>(null);
  const stop = rows.some((r) => r.node.id === focus) ? focus : rows.some((r) => r.node.id === selected) ? selected : (rows[0]?.node.id ?? null);
  const go = (id: string): void => { setFocus(id); refs.current.get(id)?.focus(); };
  const flip = (id: string): void => onExpandedChange(open.has(id) ? expanded.filter((e) => e !== id) : [...expanded, id]);
  const onKeyDown = (e: KeyboardEvent): void => {
    const i = rows.findIndex((r) => r.node.id === stop);
    const row = rows[i];
    if (!row) return;
    const folder = Boolean(row.node.children?.length);
    let next: string | undefined;
    if (e.key === 'ArrowDown') next = rows[i + 1]?.node.id;
    else if (e.key === 'ArrowUp') next = rows[i - 1]?.node.id;
    else if (e.key === 'Home') next = rows[0]?.node.id;
    else if (e.key === 'End') next = rows.at(-1)?.node.id;
    else if (e.key === 'ArrowRight') { if (folder && !open.has(row.node.id)) flip(row.node.id); else if (folder) next = rows[i + 1]?.node.id; }
    else if (e.key === 'ArrowLeft') { if (folder && open.has(row.node.id)) flip(row.node.id); else next = row.parent ?? undefined; }
    else if (e.key === 'Enter' || e.key === ' ') { if (!row.node.disabled) onSelect(row.node.id); }
    else if (isLetterKey(e)) { const n = typeAhead(rows.map((r) => r.node.label), word.current.add(e.key), i); if (n !== null) next = rows[n]!.node.id; }
    else return;
    e.preventDefault();
    if (next) go(next);
  };
  return (
    <div className="slds-tree_container">
      <h4 className={cx('slds-tree__group-header', hideTitle && 'slds-assistive-text')}>{label}</h4>
      <ul className="slds-tree" role="tree" aria-label={label} onKeyDown={onKeyDown}>
        {rows.map(({ node, level }) => {
          const folder = Boolean(node.children?.length);
          return (
            <li key={node.id} ref={(el) => { refs.current.set(node.id, el); }} role="treeitem" aria-level={level} aria-label={node.label} aria-expanded={folder ? open.has(node.id) : undefined} aria-selected={node.id === selected} aria-disabled={node.disabled || undefined} tabIndex={node.id === stop ? 0 : -1} onFocus={() => setFocus(node.id)}>
              <div className={cx('slds-tree__item', node.id === selected && 'slds-is-selected')} style={{ paddingLeft: `${(level - 1) * 1 + 0.5}rem` }} onClick={() => { if (!node.disabled) { setFocus(node.id); onSelect(node.id); } }}>
                <button type="button" tabIndex={-1} aria-hidden="true" className={cx('slds-button slds-button_icon slds-m-right_x-small', !folder && 'slds-is-disabled')} onClick={(e) => { e.stopPropagation(); flip(node.id); }}><ButtonGlyph name="utility:chevronright" className="slds-button__icon_small" /></button>
                <span className="slds-has-flexi-truncate"><span className="slds-tree__item-label slds-truncate" title={node.label}>{node.label}</span>{node.meta ? <span className="slds-tree__item-meta slds-truncate">{node.meta}</span> : null}</span>
                {node.after}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
