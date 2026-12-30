import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../../engine';
import { CARD, layoutFlow, START_WIDTH, type Drawing } from '../canvas/layout';
import { elementsOf, nameOf, START } from '../model/body';
import { mergeOf, planFlow } from '../model/plan';
import { slotsAt } from '../model/slots';
import { FLOWS } from './seeds';

const START_HEIGHT = 120;
const draw = (body: JsonObject, openFaults?: ReadonlySet<string>): Drawing => layoutFlow(body, { startHeight: START_HEIGHT, ...(openFaults && { openFaults }) });

function overlaps(d: Drawing): string[] {
  const boxes = d.nodes.map((n) => { const width = n.name === START ? START_WIDTH : CARD.width; return { name: n.name, left: n.x - width / 2, right: n.x + width / 2, top: n.y, bottom: n.y + (n.name === START ? START_HEIGHT : CARD.height) }; });
  return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map((b) => `${a.name} and ${b.name}`));
}
const step = (name: string, target?: string, more: JsonObject = {}): JsonObject => ({ name, label: name, ...(target && { connector: { targetReference: target } }), ...more });

describe('Auto-Layout', () => {
  for (const { name, body } of FLOWS) {
    it(`draws every element of ${name} once, and every way out`, () => {
      const d = draw(body);
      expect([...d.nodes.map((n) => n.name)].sort()).toEqual([START, ...elementsOf(body).map((e) => nameOf(e.node))].sort());
      expect(overlaps(d)).toEqual([]);
      expect(d.loose).toBeNull();
      const places = d.adds.flatMap((a) => a.place.map((p) => `${p.owner}.${p.slot}`));
      for (const owner of d.nodes) for (const slot of slotsAt(body, owner.name)) expect(places).toContain(`${owner.name}.${slot.id}`);
      expect(new Set(d.adds.map((a) => a.id)).size).toBe(d.adds.length);
      expect(new Set(d.lines.map((l) => l.id)).size).toBe(d.lines.length);
      for (const n of [...d.nodes, ...d.adds, ...d.ends]) { expect(n.x).toBeGreaterThan(0); expect(n.x).toBeLessThan(d.width); expect(n.y).toBeLessThan(d.height); }
    });
  }

  it('puts branches side by side and what follows them under both', () => {
    const d = draw({
      start: { connector: { targetReference: 'D' } }, assignments: [step('A', 'Z'), step('B', 'Z'), step('Z')],
      decisions: [{ name: 'D', rules: [{ name: 'R', label: 'Yes', connector: { targetReference: 'A' } }], defaultConnector: { targetReference: 'B' }, defaultConnectorLabel: 'No' }],
    });
    const at = (name: string) => d.nodes.find((n) => n.name === name)!;
    expect(at('A').y).toBe(at('B').y);
    expect(at('A').x).toBeLessThan(at('B').x);
    expect(at('Z').y).toBeGreaterThan(at('A').y);
    expect(at('Z').x).toBe(at('D').x);
    expect(d.labels.map((l) => l.text)).toEqual(['Yes', 'No']);
    // One + under the branches adds before Z on both.
    expect(d.adds.find((a) => a.place.length === 2)?.place).toEqual([{ owner: 'A', slot: 'connector' }, { owner: 'B', slot: 'connector' }]);
  });

  const decision = (yes: string | null, no: string | null, more: JsonObject = {}): JsonObject =>
    ({ name: 'D', rules: [{ name: 'R', label: 'Yes', ...(yes && { connector: { targetReference: yes } }) }], ...(no && { defaultConnector: { targetReference: no } }), defaultConnectorLabel: 'No', ...more });
  const start = { connector: { targetReference: 'D' } };
  const placesOf = (d: Drawing): string[] => d.adds.map((a) => a.place.map((p) => `${p.owner}.${p.slot}`).join(' '));

  it('brings branches that all end together before one End, with a + there for all of them', () => {
    const d = draw({ start, assignments: [step('A'), step('B')], decisions: [decision('A', 'B')] });
    expect(d.ends).toEqual([expect.objectContaining({ kind: 'end', target: null, rejoin: null })]);
    expect(placesOf(d)).toEqual(expect.arrayContaining(['A.connector', 'B.connector', 'A.connector B.connector']));
    expect(planFlow({ start, assignments: [step('A'), step('B')], decisions: [decision('A', 'B')] }).merges).toEqual(new Map([['D', null]]));
    // A branch without elements comes there too.
    expect(placesOf(draw({ start, assignments: [step('A')], decisions: [decision('A', null)] }))).toContain('A.connector D.defaultConnector');
  });

  it('does so for a decision inside a branch of another one', () => {
    const d = draw({ start: { connector: { targetReference: 'O' } }, assignments: [step('A')], decisions: [decision('A', null), { name: 'O', rules: [{ name: 'Q', connector: { targetReference: 'D' } }] }] });
    expect(d.ends).toHaveLength(1);
    expect(placesOf(d)).toEqual(expect.arrayContaining(['A.connector D.defaultConnector', 'A.connector D.defaultConnector O.defaultConnector']));
  });

  it('draws a branch that stops while the others go on with an End of its own', () => {
    const body: JsonObject = { start, assignments: [step('A', 'Z'), step('Z')], decisions: [decision('A', null, { rules: [{ name: 'R', connector: { targetReference: 'A' } }, { name: 'S', connector: { targetReference: 'Z' } }] })] };
    const d = draw(body);
    expect(mergeOf(body, 'D')).toBe('Z');
    expect(d.ends).toEqual([expect.objectContaining({ id: 'D.defaultConnector', rejoin: 'Z' }), expect.objectContaining({ id: 'Z.connector', rejoin: null })]);
  });

  it('gives every line, +, End and label an id of its own, also where one way goes on under two decisions', () => {
    const outcome = (name: string, yes: string, no?: string): JsonObject => ({ name, rules: [{ name: `${name}_Yes`, label: 'Yes', connector: { targetReference: yes } }], ...(no && { defaultConnector: { targetReference: no } }) });
    const body: JsonObject = { start: { connector: { targetReference: 'Q' } }, decisions: [outcome('Q', 'O', 'Z'), outcome('O', 'D'), outcome('D', 'A')], assignments: [step('A', 'Z'), step('Z')] };
    for (const drawn of [draw(body), ...FLOWS.map((f) => draw(f.body))]) {
      for (const list of [drawn.lines, drawn.adds, drawn.ends, drawn.labels]) expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    }
    expect(draw(body).lines.filter((l) => l.id.startsWith('A.connector')).map((l) => l.id)).toEqual(['A.connector', 'A.connector under D', 'A.connector under O', 'A.connector+Q.defaultConnector']);
  });

  it('knows at each + of a branch that ended where the others go on, also inside a decision whose ways all end', () => {
    const body: JsonObject = {
      start: { connector: { targetReference: 'O' } }, assignments: [step('A'), step('B', 'Z'), step('Z')],
      decisions: [{ name: 'O', rules: [{ name: 'Q', connector: { targetReference: 'D' } }, { name: 'P', connector: { targetReference: 'B' } }], defaultConnector: { targetReference: 'Z' } }, decision('A', null)],
    };
    const rejoin = Object.fromEntries(draw(body).adds.map((a) => [a.id, a.rejoin]));
    expect(rejoin).toMatchObject({ 'A.connector': 'Z', 'D.defaultConnector': 'Z', 'A.connector+D.defaultConnector': 'Z', 'B.connector': null, 'D.rules.0': null, 'Z.connector': null });
  });

  it('draws a "Go To" connector as one, also to what is under the other branch, unless nothing else leads there', () => {
    const to = (flag: boolean): JsonObject => ({ start, assignments: [step('A', 'Z'), { name: 'B', connector: { isGoTo: flag, targetReference: 'Z' } }, step('Z')], decisions: [decision('A', 'B')] });
    const d = draw(to(true));
    expect(d.ends.map((e) => [e.kind, e.target])).toEqual([['end', null], ['goto', 'Z']]);
    expect(draw(to(false)).ends).toHaveLength(1);
    const only = draw({ start: { connector: { isGoTo: true, targetReference: 'A' } }, assignments: [step('A')] });
    expect(only.nodes.map((n) => n.name)).toEqual([START, 'A']);
    expect(only.loose).toBeNull();
  });

  it('shows a way back as a "Go to"', () => {
    const d = draw({ start: { connector: { targetReference: 'A' } }, assignments: [step('A', 'B'), step('B', 'A')] });
    expect(d.ends).toMatchObject([{ kind: 'goto', target: 'A' }]);
  });

  it('draws a loop with its body going back to it', () => {
    const body: JsonObject = { start: { connector: { targetReference: 'L' } }, loops: [{ name: 'L', collectionReference: 'v', nextValueConnector: { targetReference: 'A' }, noMoreValuesConnector: { targetReference: 'Z' } }], assignments: [step('A', 'L'), step('Z')] };
    const d = draw(body);
    const at = (name: string) => d.nodes.find((n) => n.name === name)!;
    expect(at('A').x).toBeGreaterThan(at('L').x);
    expect(at('Z').x).toBe(at('L').x);
    expect(d.lines.some((l) => l.id.endsWith(' back'))).toBe(true);
    expect(d.ends).toHaveLength(1);
  });

  it('draws fault paths at the side, dashed, and an empty one that was asked for', () => {
    const body: JsonObject = { start: { connector: { targetReference: 'G' } }, recordLookups: [step('G', 'A', { object: 'Lead', faultConnector: { targetReference: 'F' } })], assignments: [step('A'), step('F', 'A')] };
    const d = draw(body);
    expect(d.nodes.map((n) => n.name).sort()).toEqual([START, 'A', 'F', 'G']);
    expect(d.lines.filter((l) => l.fault).length).toBeGreaterThan(1);
    expect(d.ends.find((e) => e.kind === 'goto')?.target).toBe('A');
    const { faultConnector: _gone, ...plain } = (body['recordLookups'] as JsonObject[])[0]!;
    const asked = draw({ ...body, recordLookups: [plain] }, new Set(['G']));
    expect(asked.adds.some((a) => a.place[0]!.slot === 'faultConnector')).toBe(true);
  });

  it('keeps elements nothing leads to, apart from the others', () => {
    const d = draw({ start: { connector: { targetReference: 'A' } }, assignments: [step('A'), step('Lost', 'Lost2'), step('Lost2')] });
    expect(d.nodes).toHaveLength(4);
    expect(d.loose).not.toBeNull();
  });

  it('draws scheduled paths as ways out of the Start', () => {
    const d = draw({ start: { object: 'Lead', connector: { targetReference: 'A' }, scheduledPaths: [{ name: 'P', label: 'One day later', connector: { targetReference: 'B' } }] }, assignments: [step('A'), step('B')] });
    expect(d.labels.map((l) => l.text)).toEqual(['Run Immediately', 'One day later']);
    expect(d.ends).toHaveLength(2);
  });
});
