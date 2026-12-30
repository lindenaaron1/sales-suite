import { useMemo, useState, type RefObject } from 'react';
import { Combobox, Icon, Popover, SearchInput } from '../../../ui';
import { useEditor } from '../editor/context';
import { elementsOf, labelOf, nameOf } from '../model/body';
import type { Place } from '../model/edit';
import { iconOf, kindLabel, toolsFor, type Tool } from '../model/kinds';

export interface AddMenuProps {
  readonly anchor: RefObject<HTMLElement | null>;
  readonly place: Place;
  /** Nothing follows here: the path can lead to an element that is on the canvas. */
  readonly atEnd: boolean;
  /** Ends this branch, while the others go on; null where that can't be. */
  readonly onEnd: ((place: Place) => void) | null;
  readonly onClose: () => void;
  readonly onAdd: (tool: Tool, place: Place) => void;
  readonly onPaste: (place: Place) => void;
  readonly onConnect: (place: Place, target: string) => void;
}
/** "Add Element", behind each + of the canvas. */
export function AddMenu({ anchor, place, atEnd, onEnd, onClose, onAdd, onPaste, onConnect }: AddMenuProps) {
  const { body, state, actions } = useEditor();
  const [find, setFind] = useState('');
  const words = find.trim().toLowerCase();
  const tools = useMemo(() => toolsFor(body, actions.length > 0), [body, actions]);
  const shown = tools.filter((t) => t.label.toLowerCase().includes(words));
  const own = new Set(place.map((p) => p.owner));
  const targets = elementsOf(body).filter(({ node }) => !own.has(nameOf(node)));
  return (
    <Popover open anchor={anchor} onClose={onClose} side="right" align="start" label="Add Element" title="Add Element" className="fb-add-menu">
      <SearchInput autoFocus label="Search elements" placeholder="Search elements..." value={find} onChange={setFind} onKeyDown={(e) => { if (e.key === 'Enter' && words && shown[0]) { e.preventDefault(); onAdd(shown[0], place); } }} />
      {state.clip.length && !words ? <button type="button" className="fb-add-row" onClick={() => onPaste(place)}><Icon name="utility:paste" size="small" /><span>Paste {state.clip.length} {state.clip.length === 1 ? 'Element' : 'Elements'}</span></button> : null}
      {(['Interaction', 'Logic', 'Data'] as const).map((group) => {
        const some = shown.filter((t) => t.group === group);
        return some.length ? (
          <div key={group} role="group" aria-label={group}>
            <h4 className="fb-add-group">{group}</h4>
            {some.map((t) => <button key={t.id} type="button" className="fb-add-row" title={t.description} onClick={() => onAdd(t, place)}><Icon {...iconOf(t)} size="small" /><span>{t.label}</span></button>)}
          </div>
        ) : null;
      })}
      {onEnd && 'end'.includes(words) ? (
        <div role="group" aria-label="End">
          <button type="button" className="fb-add-row" title="This path ends here. The other paths go on." onClick={() => onEnd(place)}><Icon name="utility:stop" size="small" /><span>End</span></button>
        </div>
      ) : shown.length ? null : <p className="lb-weak">No matching elements.</p>}
      {(atEnd || onEnd) && targets.length && !words ? (
        <div className="fb-add-connect"><Combobox searchable label="Connect to Element" placeholder="Search elements..." value={null} options={targets.map(({ kind, node }) => ({ value: nameOf(node), label: labelOf(node), description: kindLabel(kind, node) }))} onChange={(v) => v && onConnect(place, v)} /></div>
      ) : null}
    </Popover>
  );
}
