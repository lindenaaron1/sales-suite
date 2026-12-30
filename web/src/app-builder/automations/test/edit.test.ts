import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../../engine';
import { validateFlow } from '../../../../../packages/platform/src/automation/validate';
import { layoutFlow } from '../canvas/layout';
import { Program, type FlowBody } from '../flow';
import { elementsOf, findElement, nameOf, objects, resourcesOf, START } from '../model/body';
import { compareFlows } from '../model/compare';
import { branchesWithElements, canEndAt, copyElements, insertElement, leadTo, pasteElements, removeElement } from '../model/edit';
import { newFlow, type NewFlowType } from '../model/create';
import { newElement, toolsFor } from '../model/kinds';
import { lockOf } from '../model/locks';
import { renameEverywhere, usesInFlow } from '../model/rename';
import { targetOf } from '../model/slots';
import { editFlow, isDirty, openFlow, type FlowState } from '../model/state';
import { FLOWS, flowNamed, seedCatalog } from './seeds';

const problems = (body: JsonObject) => {
  const program = new Program({ name: 'Test', label: 'Test', version: 1, body: body as unknown as FlowBody }, { catalog: seedCatalog(), actions: new Map() });
  return validateFlow(program, []);
};
const open = (name: string): FlowState => { const f = flowNamed(name); return openFlow({ draft: { label: f.label, body: f.body }, isNew: false, locks: f.lockedParts ?? [], readOnly: null }); };

describe('the seeded automations', () => {
  for (const { name, label, body } of FLOWS) {
    it(`${name}: opened and saved unchanged, it is the same`, () => {
      const before = JSON.stringify(body);
      const state = openFlow({ draft: { label, body }, isNew: false, locks: [], readOnly: null });
      expect(isDirty(state)).toBe(false);
      const looked = [...elementsOf(body)].reduce((s, e) => editFlow(s, { type: 'select', names: [nameOf(e.node)] }), state);
      expect(isDirty(looked)).toBe(false);
      expect(JSON.stringify(looked.now.body)).toBe(before);
    });
    it(`${name}: an element added anywhere and deleted again leaves it as it was`, () => {
      const places = layoutFlow(body, { startHeight: 100 }).adds.map((a) => a.place);
      const tools = toolsFor(body, false);
      expect(tools.length).toBeGreaterThan(3);
      for (const [i, place] of places.entries()) {
        const element = newElement(body, tools[i % tools.length]!);
        const added = insertElement(body, place, element);
        for (const ref of place) expect(targetOf(added, ref)).toBe(nameOf(element.node));
        expect(removeElement(added, nameOf(element.node))).toEqual(body);
      }
    });
    it(`${name}: names changed there and back leave it as it was`, () => {
      for (const { node } of [...elementsOf(body), ...resourcesOf(body)]) {
        const own = nameOf(node);
        const renamed = renameEverywhere(body, own, 'Quite_New');
        expect(JSON.stringify(renamed)).not.toMatch(new RegExp(`"${own}"|\\{!${own}[.}]`));
        expect(problems(renamed).filter((p) => p.severity === 'error')).toHaveLength(problems(body).filter((p) => p.severity === 'error').length);
        expect(renameEverywhere(renamed, 'Quite_New', own)).toEqual(body);
      }
    });
    it(`${name}: a copy pasted at the start adds no broken references`, () => {
      const clip = copyElements(body, elementsOf(body).map((e) => nameOf(e.node)));
      const { body: pasted, names } = pasteElements(body, [{ owner: START, slot: 'connector' }], clip);
      expect(names).toHaveLength(clip.length);
      expect(elementsOf(pasted)).toHaveLength(clip.length * 2);
      const messages = problems(pasted).map((p) => p.message);
      expect(messages.filter((m) => /more than once|doesn't exist/.test(m))).toEqual([]);
      // The copy of what hangs on a scheduled path has nothing that leads to it yet, and the screen says so.
      const apart = objects((body['start'] as JsonObject)['scheduledPaths']).filter((p) => p['connector']).length;
      expect(messages.filter((m) => /never runs/.test(m))).toHaveLength(apart);
    });
  }
});

it('a new automation that starts by itself opens with its start chosen; any other one with nothing', () => {
  const chosen = (type: NewFlowType, isNew = true, readOnly: string | null = null) => openFlow({ draft: newFlow(type), isNew, locks: [], readOnly }).selected;
  expect([chosen('record'), chosen('scheduled'), chosen('screen'), chosen('autolaunched')]).toEqual([[START], [START], [], []]);
  expect([chosen('record', false), chosen('record', true, 'Fixed')]).toEqual([[], []]);
});

describe('deleting', () => {
  const body: JsonObject = {
    start: { connector: { targetReference: 'D' } },
    decisions: [{ name: 'D', label: 'D', rules: [{ name: 'R', label: 'Yes', connector: { targetReference: 'A' } }], defaultConnector: { targetReference: 'B' } }],
    assignments: [{ name: 'A', connector: { targetReference: 'Z' } }, { name: 'B', connector: { targetReference: 'Z' } }, { name: 'Z' }],
  };
  it('asks about branches with elements, and keeps the one that is chosen', () => {
    expect(branchesWithElements(body, 'D').map((b) => b.count)).toEqual([1, 1]);
    const kept = removeElement(body, 'D', 'rules.0');
    expect(elementsOf(kept).map((e) => nameOf(e.node))).toEqual(['A', 'Z']);
    expect(targetOf(kept, { owner: START, slot: 'connector' })).toBe('A');
    const none = removeElement(body, 'D');
    expect(elementsOf(none).map((e) => nameOf(e.node))).toEqual(['Z']);
    expect(targetOf(none, { owner: START, slot: 'connector' })).toBe('Z');
  });
  it('empties a loop whose only element goes', () => {
    const loop: JsonObject = { start: { connector: { targetReference: 'L' } }, loops: [{ name: 'L', collectionReference: 'v', nextValueConnector: { targetReference: 'A' } }], assignments: [{ name: 'A', connector: { targetReference: 'L' } }] };
    const empty = removeElement(loop, 'A');
    expect(targetOf(empty, { owner: 'L', slot: 'nextValueConnector' })).toBeNull();
    const again = insertElement(empty, [{ owner: 'L', slot: 'nextValueConnector' }], { kind: 'assignments', node: { name: 'A' } });
    expect(targetOf(again, { owner: 'A', slot: 'connector' })).toBe('L');
  });
});

describe('branches that come together again', () => {
  const at = (owner: string, slot: string) => ({ owner, slot });
  const ends: JsonObject = {
    start: { connector: { targetReference: 'D' } },
    decisions: [{ name: 'D', label: 'D', rules: [{ name: 'R', label: 'Yes', connector: { targetReference: 'A' } }], defaultConnectorLabel: 'No' }], assignments: [{ name: 'A' }],
  };
  const both = [at('A', 'connector'), at('D', 'defaultConnector')];
  const joined = insertElement(ends, both, { kind: 'assignments', node: { name: 'Z' } });
  const three: JsonObject = {
    ...joined, decisions: [{ name: 'D', rules: [{ name: 'R', connector: { targetReference: 'A' } }, { name: 'S', connector: { targetReference: 'Z' } }], defaultConnector: { targetReference: 'Z' } }],
  };

  it('stores a step after them once, and undoes it to what was there', () => {
    expect(both.map((ref) => targetOf(joined, ref))).toEqual(['Z', 'Z']);
    expect(elementsOf(joined).filter((e) => nameOf(e.node) === 'Z')).toHaveLength(1);
    expect(removeElement(joined, 'Z')).toEqual(ends);
    let s = openFlow({ draft: { label: 'T', body: ends }, isNew: false, locks: [], readOnly: null });
    s = editFlow(s, { type: 'edit', body: joined });
    expect(editFlow(s, { type: 'undo' }).now.body).toEqual(ends);
    expect(editFlow(editFlow(s, { type: 'undo' }), { type: 'redo' }).now.body).toEqual(joined);
  });

  it('lets one branch end, but not the last one and none in a loop, and joins it again', () => {
    expect(canEndAt(joined, [both[1]!])).toBe(true);
    expect(canEndAt(joined, both)).toBe(false);
    expect(canEndAt(joined, [at('Z', 'connector')])).toBe(false);
    const ended = leadTo(joined, [both[1]!], null);
    expect(canEndAt(ended, [both[0]!])).toBe(false);
    const stopped = leadTo(three, [both[1]!], null);
    const end = layoutFlow(stopped, { startHeight: 0 }).ends.find((e) => e.rejoin !== null)!;
    expect(leadTo(stopped, end.place, end.rejoin)).toEqual(three);
    const loop: JsonObject = {
      start: { connector: { targetReference: 'L' } }, loops: [{ name: 'L', collectionReference: 'v', nextValueConnector: { targetReference: 'D' } }],
      decisions: [{ name: 'D', rules: [{ name: 'R', connector: { targetReference: 'L' } }], defaultConnector: { targetReference: 'L' } }],
    };
    expect(canEndAt(loop, [at('D', 'defaultConnector')])).toBe(false);
  });

  it('keeps what follows the merge when the decision goes, whichever branch stays', () => {
    const ended = leadTo(three, [both[0]!], null);
    const names = (b: JsonObject) => elementsOf(b).map((e) => nameOf(e.node)).sort();
    expect(branchesWithElements(ended, 'D').map((b) => b.count)).toEqual([1, 0, 0]);
    expect(names(removeElement(ended, 'D', 'rules.0'))).toEqual(['A', 'Z']);
    expect(names(removeElement(ended, 'D'))).toEqual(['Z']);
    expect(removeElement(ends, 'D')['start']).toEqual({});
    expect(JSON.stringify([removeElement(ended, 'D', 'rules.0'), removeElement(ended, 'D'), removeElement(ends, 'D')])).not.toContain('isGoTo');
    // A decision in a branch of another one, whose own branches don't both go on.
    const nested: JsonObject = {
      start: { connector: { targetReference: 'O' } }, assignments: [{ name: 'A', connector: { targetReference: 'Z' } }, { name: 'Z' }],
      decisions: [{ name: 'O', rules: [{ name: 'Q', connector: { targetReference: 'D' } }], defaultConnector: { targetReference: 'Z' } }, { name: 'D', rules: [{ name: 'R', connector: { targetReference: 'A' } }] }],
    };
    expect(targetOf(removeElement(nested, 'D'), at('O', 'rules.0'))).toBe('Z');
  });

  it('keeps a "Go To" a "Go To" when an element is put before it and taken out again', () => {
    const body: JsonObject = { ...joined, decisions: [{ name: 'D', rules: [{ name: 'R', connector: { targetReference: 'A' } }], defaultConnector: { isGoTo: true, targetReference: 'Z' } }] };
    for (const tool of toolsFor(body, false)) {
      const element = newElement(body, tool);
      const added = insertElement(body, [both[1]!], element);
      expect(layoutFlow(added, { startHeight: 0 }).ends.some((e) => e.kind === 'goto' && e.target === 'Z')).toBe(true);
      expect(removeElement(added, nameOf(element.node))).toEqual(body);
    }
  });

  it('takes the mark off a "Go To" that is the only way to its element', () => {
    const only: JsonObject = { start: { connector: { isGoTo: true, targetReference: 'A' } }, assignments: [{ name: 'A', label: 'A' }] };
    const added = insertElement(only, [at(START, 'connector')], { kind: 'assignments', node: { name: 'N' } });
    expect((added['assignments'] as JsonObject[]).find((a) => a['name'] === 'N')).toEqual({ name: 'N', connector: { targetReference: 'A' } });
    expect(removeElement(added, 'N')).toEqual({ ...only, start: { connector: { targetReference: 'A' } } });
    // The other way to Z goes with A, and the "Go To" is then the only one.
    const across: JsonObject = { start: { connector: { targetReference: 'D' } }, decisions: [{ name: 'D', rules: [{ name: 'R', connector: { targetReference: 'O' } }], defaultConnector: { isGoTo: true, targetReference: 'Z' } }, { name: 'O', rules: [{ name: 'Q', connector: { targetReference: 'Z' } }] }], assignments: [{ name: 'Z' }] };
    expect((removeElement(across, 'O')['decisions'] as JsonObject[])[0]!['defaultConnector']).toEqual({ targetReference: 'Z' });
  });

  it('leads a kept branch that went back to the decision to where the others go on, or ends it', () => {
    const rounds = (goTo: boolean, more: JsonObject = {}): JsonObject => ({
      start: { connector: { targetReference: 'D' } }, assignments: [{ name: 'A', connector: { ...(goTo && { isGoTo: true }), targetReference: 'D' } }, { name: 'Z' }],
      decisions: [{ name: 'D', rules: [{ name: 'R', connector: { targetReference: 'A' } }], defaultConnector: { targetReference: 'Z' }, ...more }],
    });
    const left = (b: JsonObject) => elementsOf(b).map((e) => nameOf(e.node)).sort();
    for (const body of [rounds(true), rounds(false)]) {
      // Z is behind the other branch only, and the window says so.
      expect(branchesWithElements(body, 'D').map((b) => b.count)).toEqual([1, 1]);
      const kept = removeElement(body, 'D', 'rules.0');
      expect(left(kept)).toEqual(['A']);
      expect(targetOf(kept, at('A', 'connector'))).toBeNull();
      expect(left(removeElement(body, 'D', 'defaultConnector'))).toEqual(['Z']);
    }
    const met = rounds(true, { rules: [{ name: 'R', connector: { targetReference: 'A' } }, { name: 'S', connector: { targetReference: 'Z' } }] });
    expect(branchesWithElements(met, 'D').map((b) => b.count)).toEqual([1, 0, 0]);
    const kept = removeElement(met, 'D', 'rules.0');
    expect([targetOf(kept, at(START, 'connector')), targetOf(kept, at('A', 'connector'))]).toEqual(['A', 'Z']);
    expect(JSON.stringify(kept)).not.toContain('isGoTo');
  });

  it('counts the elements on fault paths too, and not those another path leads to', () => {
    const body: JsonObject = {
      start: { connector: { targetReference: 'O' } }, assignments: [{ name: 'F' }, { name: 'B' }, { name: 'S' }],
      recordLookups: [{ name: 'G', object: 'Lead', faultConnector: { targetReference: 'F' }, connector: { isGoTo: true, targetReference: 'S' } }],
      decisions: [{ name: 'O', rules: [{ name: 'Q', connector: { targetReference: 'D' } }], defaultConnector: { targetReference: 'S' } }, { name: 'D', rules: [{ name: 'R', connector: { targetReference: 'G' } }], defaultConnector: { targetReference: 'B' } }],
    };
    expect(branchesWithElements(body, 'D').map((b) => b.count)).toEqual([2, 1]);
  });

  it('a copied decision goes on at the step after the place', () => {
    const { body, names } = pasteElements(joined, [at('Z', 'connector')], copyElements(joined, ['D', 'A']));
    expect(names).toHaveLength(2);
    expect(layoutFlow(body, { startHeight: 0 }).ends).toHaveLength(1);
    expect(problems(body).filter((p) => /never runs|doesn't exist/.test(p.message))).toEqual([]);
  });

  it('says in words where a path goes on in the comparison of versions', () => {
    expect(compareFlows(joined, leadTo(joined, [both[1]!], null))).toMatchObject([{ path: 'Decisions > D > Default > Goes on at', before: 'Z', after: 'End' }]);
    expect(compareFlows(leadTo(joined, [both[0]!], null), leadTo(joined, [both[0]!], 'D', true))).toMatchObject([{ path: 'Assignments > A > Goes on at', before: 'End', after: 'Go to D' }]);
  });
});

describe('the editor', () => {
  it('undoes and redoes, and keeps typed letters together', () => {
    let s = open('Review_Lead');
    const label = (text: string) => { s = editFlow(s, { type: 'edit', label: text, body: { ...s.now.body, label: text }, key: 'label' }); };
    label('S'); label('St'); label('Sta');
    expect(s.past).toHaveLength(1);
    expect(isDirty(s)).toBe(true);
    s = editFlow(s, { type: 'undo' });
    expect(isDirty(s)).toBe(false);
    s = editFlow(s, { type: 'redo' });
    expect(s.now.label).toBe('Sta');
  });
  it('keeps a resource that was made while a panel was open', () => {
    let s = open('Review_Lead');
    const drawn = s.now.body;
    const made = { name: 'vNew', dataType: 'String' };
    s = editFlow(s, { type: 'edit', body: { ...drawn, variables: [...(drawn['variables'] as JsonObject[] | undefined ?? []), made] } });
    s = editFlow(s, { type: 'edit', body: (now) => ({ ...now, description: 'From the panel' }) });
    expect(s.now.body['description']).toBe('From the panel');
    expect(s.now.body['variables']).toContainEqual(made);
  });
  it('keeps the panel of an element that gets another name, and opens a new one for another element', () => {
    let s = open('Same_Company_Leads');
    s = editFlow(s, { type: 'select', names: ['Mark_All'] });
    const { panel } = s;
    s = editFlow(s, { type: 'edit', body: renameEverywhere(s.now.body, 'Mark_All', 'Mark_Each'), select: 'Mark_Each', renames: true });
    expect(s.selected).toEqual(['Mark_Each']);
    expect(s.panel).toBe(panel);
    expect(editFlow(s, { type: 'select', names: ['Mark_Each'] }).panel).toBe(panel);
    expect(editFlow(s, { type: 'select', names: ['Any_Found'] }).panel).not.toBe(panel);
  });
  it('refuses a change of a locked formula, and says why', () => {
    const flow = FLOWS.find((f) => f.lockedParts?.some((p) => p.path.startsWith('formulas[')))!;
    expect(flow).toBeDefined();
    const part = flow.lockedParts!.find((p) => p.path.startsWith('formulas['))!;
    const name = /name=([^\]]+)/.exec(part.path)![1]!;
    const s = open(flow.name);
    expect(lockOf(s.locks, 'formulas', name)).toBe(part.reason);
    const formulas = (s.now.body['formulas'] as JsonObject[]).map((f) => (f['name'] === name ? { ...f, expression: 'false' } : f));
    const after = editFlow(s, { type: 'edit', body: { ...s.now.body, formulas } });
    expect(after.now).toBe(s.now);
    expect(after.refused?.reason).toBe(part.reason);
    expect(editFlow(s, { type: 'edit', body: renameEverywhere(s.now.body, name, 'Other') }).refused).not.toBeNull();
  });
  it('changes nothing in an automation that is read-only', () => {
    const f = flowNamed('Same_Company_Leads');
    const s = openFlow({ draft: { label: f.label, body: f.body }, isNew: false, locks: [], readOnly: 'This automation is fixed.' });
    const after = editFlow(s, { type: 'edit', body: removeElement(s.now.body, 'Mark_All') });
    expect(isDirty(after)).toBe(false);
    expect(after.refused?.reason).toMatch(/is fixed/);
  });
  it('finds where a resource is used', () => {
    const { body } = flowNamed('Same_Company_Leads');
    expect(usesInFlow(body, 'vTask').map((u) => u.owner)).toEqual(['Build_Task']);
    expect(usesInFlow(body, 'fDesc').map((u) => u.owner)).toEqual(['Build_Task']);
    expect(usesInFlow(body, 'Get_Same_Company').map((u) => u.owner).sort()).toEqual(['Any_Found', 'Loop_Leads']);
    expect(findElement(body, 'Mark_All')).toBeDefined();
  });
});

it('a new name reaches a text with spaces in its marks, and one that never closes them takes no time', () => {
  const body = (text: string): JsonObject => ({ textTemplates: [{ name: 'Words', text }] });
  expect(renameEverywhere(body('{! City.Name } {!City}{!Town}'), 'City', 'Place')).toEqual(body('{! Place.Name } {!Place}{!Town}'));
  const open = body(`{!${' '.repeat(2_000)}`);
  const began = performance.now();
  expect(renameEverywhere(open, 'City', 'Place')).toEqual(open);
  expect(performance.now() - began).toBeLessThan(1_000);
}, 60_000);
