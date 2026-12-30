import { useState } from 'react';
import { Button, Modal, RadioGroup } from '../../../ui';
import type { JsonObject } from '../../engine';
import { findElement, labelOf, START } from '../model/body';
import { branchesWithElements, removeElement } from '../model/edit';
import { kindLabel } from '../model/kinds';
import type { FlowAction, FlowState } from '../model/state';

/** Stopped at an element with more than one filled branch: the person says which one stays. */
interface Asked { readonly body: JsonObject; readonly name: string; readonly rest: readonly string[] }
const NONE = ' none';

/** Takes elements off the canvas, and asks about the branches of a Decision or a Wait. */
export function useRemove(state: FlowState, dispatch: (action: FlowAction) => void) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [keep, setKeep] = useState(NONE);
  const go = (start: JsonObject, names: readonly string[]): void => {
    let body = start;
    // Elements without branches first: a branch that is emptied that way needs no question.
    const queue = [...names].sort((a, b) => branchesWithElements(start, a).length - branchesWithElements(start, b).length);
    for (let i = 0; i < queue.length; i += 1) {
      const name = queue[i]!;
      const filled = branchesWithElements(body, name).filter((b) => b.count > 0);
      if (filled.length) {
        setKeep(NONE);
        setAsked({ body, name, rest: queue.slice(i + 1) });
        return;
      }
      body = removeElement(body, name);
    }
    setAsked(null);
    dispatch({ type: 'edit', body, select: null });
  };
  const remove = (names: readonly string[]): void => {
    if (state.readOnly !== null) return;
    const real = names.filter((n) => n !== START && findElement(state.now.body, n));
    if (real.length) go(state.now.body, real);
  };

  const element = asked && findElement(asked.body, asked.name);
  const window_ = asked && element ? (
    <Modal title={`Delete ${labelOf(element.node)}?`} onClose={() => setAsked(null)}
      footer={<><Button onClick={() => setAsked(null)}>Cancel</Button><Button variant="destructive" onClick={() => go(removeElement(asked.body, asked.name, keep === NONE ? null : keep), asked.rest)}>Delete</Button></>}>
      <RadioGroup label={`This ${kindLabel(element.kind, element.node)} element has paths with elements. What do you want to do with them?`} value={keep} onChange={setKeep}
        options={[...branchesWithElements(asked.body, asked.name).filter((b) => b.count > 0).map((b) => ({ value: b.slot, label: `Keep the elements of the ${b.label} path`, description: `${b.count} ${b.count === 1 ? 'element stays' : 'elements stay'}. The other paths are deleted.` })), { value: NONE, label: 'Delete all paths' }]} />
    </Modal>
  ) : null;
  return { remove, window: window_ };
}
