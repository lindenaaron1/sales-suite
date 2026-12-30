import type { Json, JsonObject } from '@sales-suite/platform';

/** The lists of an automation by the first word of a place, with what Flow Builder calls their items. */
const LISTS: Readonly<Record<string, readonly [list: string, one: string]>> = {
  Assignments: ['assignments', 'Assignment'], Decisions: ['decisions', 'Decision'], Loops: ['loops', 'Loop'], 'Record lookups': ['recordLookups', 'Get Records'], 'Record creates': ['recordCreates', 'Create Records'],
  'Record updates': ['recordUpdates', 'Update Records'], 'Record deletes': ['recordDeletes', 'Delete Records'], 'Action calls': ['actionCalls', 'Action'], Subflows: ['subflows', 'Subflow'],
  'Collection processors': ['collectionProcessors', 'Collection'], Transforms: ['transforms', 'Transform'], Waits: ['waits', 'Wait'], 'Custom errors': ['customErrors', 'Custom Error'], Screens: ['screens', 'Screen'],
  Variables: ['variables', 'variable'], Constants: ['constants', 'constant'], Formulas: ['formulas', 'formula'], 'Text templates': ['textTemplates', 'text template'], Choices: ['choices', 'choice'], 'Dynamic choice sets': ['dynamicChoiceSets', 'choice set'],
};

/** What part of an element it is, where that says more than the element alone. The first that fits counts. */
const PARTS: readonly (readonly [RegExp, string])[] = [
  [/> Visibility rule/, 'when it is shown'], [/> (Filters|Conditions|Rules)( >|$)/, 'a condition'], [/> Input assignments/, 'a value it sets'], [/> (Input parameters)/, 'an input'], [/> (Output assignments|Output parameters)/, 'an output'],
  [/> Assignment items/, 'a value it sets'], [/> Fields/, 'a field on it'], [/> (Queried fields|Sort)/, 'the fields it reads'],
];

const listOf = (body: JsonObject, key: string): readonly JsonObject[] =>
  (Array.isArray(body[key]) ? (body[key] as Json[]).filter((i): i is JsonObject => typeof i === 'object' && i !== null && !Array.isArray(i)) : []);

/** `Record updates > Set_status > Input assignments > Status`, as Flow Builder shows it: `Update Records "Set status", a value it sets`. */
export function placeInFlow(body: JsonObject, place: string): string {
  const [first, name] = place.split(' > ');
  if (first === 'Start') return /> Scheduled paths/.test(place) ? 'a scheduled path' : /> (Filters|Filter formula)/.test(place) || /Filter/.test(place) ? 'the entry conditions' : 'what starts it';
  const known = LISTS[first!];
  if (!known || name === undefined) return known ? known[1] : place;
  const label = listOf(body, known[0]).find((e) => e['name'] === name)?.['label'];
  const part = PARTS.find(([test]) => test.test(place))?.[1];
  return `${known[1]} "${typeof label === 'string' && label !== '' ? label : name}"${part ? `, ${part}` : ''}`;
}
