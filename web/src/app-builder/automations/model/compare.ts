import type { JsonObject } from '../../engine';
import { diffBodies } from '../flow';

type Change = ReturnType<typeof diffBodies>[number];

const WAY = /^(.*) > ([A-Z][\w ]* connector|Connector)(?: > (Target reference|Is go to))?$/;

/** The differences between two versions; where a path goes on is said in words: the next element, "Go to ..." or "End". */
export function compareFlows(before: JsonObject, after: JsonObject): readonly Change[] {
  return diffBodies(before, after).map((change) => {
    const [, holder, connector, part] = WAY.exec(change.path) ?? [];
    if (holder === undefined || connector === undefined) return change;
    const way = connector === 'Connector' ? holder : `${holder} > ${connector.replace(/ connector$/, '')}`;
    if (part === 'Is go to') return { ...change, path: `${way} > Is a "Go to"`, before: change.before === 'true' ? 'Yes' : 'No', after: change.after === 'true' ? 'Yes' : 'No' };
    return { ...change, path: `${way} > Goes on at`, before: target(change.before), after: target(change.after) };
  });
}

function target(text: string | null): string {
  if (text === null) return 'End';
  const name = /Target reference: ([^,]*)/.exec(text)?.[1] ?? text;
  return /Is go to: true/.test(text) ? `Go to ${name}` : name;
}
