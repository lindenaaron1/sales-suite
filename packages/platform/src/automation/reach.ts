import type { RunContext } from '../contracts.js';
import type { FlowConnector, FlowElement } from './metadata.js';
import type { Program } from './program.js';
import { namesInFormulas } from './references.js';

/** Where a run can go from an element, by the name of the connector. */
export function connectorsOf({ node }: FlowElement): [string, FlowConnector | null | undefined][] {
  const found: [string, FlowConnector | null | undefined][] = [];
  const any = node as unknown as Record<string, unknown>;
  for (const key of ['connector', 'faultConnector', 'defaultConnector', 'nextValueConnector', 'noMoreValuesConnector']) found.push([key, any[key] as FlowConnector | null | undefined]);
  for (const list of ['rules', 'waitEvents']) for (const item of (any[list] as { connector?: FlowConnector | null }[] | undefined) ?? []) found.push(['connector', item.connector]);
  return found;
}

/** The objects whose records an automation finds, is handed or reaches through a lookup, also in its subflows: what its screens may show. */
export async function objectsRead(programOf: (ctx: RunContext, name: string, version?: number) => Promise<Program | null>, ctx: RunContext, flow: string, version?: number): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  const seen = new Set<string>();
  const walk = async (name: string, of?: number): Promise<void> => {
    if (seen.has(name)) return;
    seen.add(name);
    const program = await programOf(ctx, name, of);
    if (!program) return;
    const { body } = program.source;
    const { catalog } = program.deps;
    const handed = (body.variables ?? []).filter((v) => v.isInput).map((v) => v.objectType);
    const shown = [...program.screenFields.values()].flatMap(({ field }) => field.objectFieldReference ?? []);
    const paths = new Set([...program.references.filter((r) => r.use !== 'target').map((r) => r.path), ...shown, ...namesInFormulas(body)]);
    const through: string[] = [];
    for (const path of paths) through.push(...(await objectsHandedBack(path, program, (inner) => programOf(ctx, inner))) ?? objectsOn(path, program));
    const asked = [
      ...(body.recordLookups ?? []).map((get) => ({ object: get.object, fields: [...(get.queriedFields ?? []), ...(get.outputAssignments ?? []).map((o) => o.field)] })),
      ...(body.dynamicChoiceSets ?? []).map((set) => ({
        object: set.object ?? (set.collectionReference ? program.typeOf(set.collectionReference).object : null),
        fields: [set.displayField, set.valueField, ...(set.outputAssignments ?? []).map((o) => o.field)],
      })),
    ].flatMap(({ object, fields }) => (object ? [object, ...fields.flatMap((field) => (field ? catalog.objectsAlong(object, field.split('.')) : []))] : []));
    for (const object of [...handed, ...through, ...asked]) if (object) found.add(object);
    for (const inner of body.subflows ?? []) await walk(inner.flowName);
  };
  await walk(flow, version);
  return found;
}

/** The same for a record that an automation inside hands back: `Inner.varBoat.Lead__r.Company`. Null when the path starts elsewhere. */
async function objectsHandedBack(path: string, program: Program, programOf: (name: string) => Promise<Program | null>): Promise<string[] | null> {
  const [first, output, ...rest] = path.split('.') as [string, ...string[]];
  const element = program.elements.get(first);
  if (element?.kind !== 'subflows' || !output) return null;
  const variable = (await programOf(element.node.flowName))?.resources.get(output);
  return variable?.kind === 'variables' && variable.node.objectType ? program.deps.catalog.objectsAlong(variable.node.objectType, rest) : [];
}

/** The objects a reference goes through from the record it starts at: Boat, Lead and User for `Get_Boat.Lead__r.Owner.Name`. */
function objectsOn(path: string, program: Program): string[] {
  const parts = path.split('.');
  if (/^\$user$/i.test(parts[0]!)) return program.deps.catalog.objectsAlong('User', parts.slice(1));
  for (let i = 1; i < parts.length; i++) {
    const start = program.resolve(parts.slice(0, i).join('.'))?.type;
    if (start?.type === 'record' && start.object && !start.collection) return program.deps.catalog.objectsAlong(start.object, parts.slice(i));
  }
  return [];
}

/** Every element that a scheduled path may come to, also in its subflows. */
export async function elementsOfPath(programOf: (ctx: RunContext, name: string) => Promise<Program | null>, ctx: RunContext, flow: string, path: string): Promise<FlowElement[]> {
  const found: FlowElement[] = [];
  const seen = new Set<string>();
  const walk = async (program: Program, from: string | null | undefined): Promise<void> => {
    const open = [from];
    while (open.length > 0) {
      const name = open.pop();
      const element = name ? program.elements.get(name) : undefined;
      if (!element || seen.has(`${program.name}|${name}`)) continue;
      seen.add(`${program.name}|${name}`);
      found.push(element);
      open.push(...connectorsOf(element).map(([, connector]) => connector?.targetReference));
      if (element.kind !== 'subflows') continue;
      const inner = await programOf(ctx, element.node.flowName);
      if (inner) await walk(inner, inner.start);
    }
  };
  const program = await programOf(ctx, flow);
  const start = program?.source.body.start?.scheduledPaths?.find((p) => (p.name ?? 'AsyncAfterCommit') === path);
  if (program) await walk(program, start?.connector?.targetReference);
  return found;
}
