import type { DesignKind, FieldDef, JsonObject, RunContext } from '@sales-suite/platform';
import type { DesignProblem } from '@sales-suite/platform/api';
import { shapeProblems, type FlowBody } from '@sales-suite/platform/automation';
import { isIcon, readPage, textProblem, validatePage } from '@sales-suite/platform/page-engine';
import type { BuilderDeps } from './deps.js';
import { isUtilityBar, utilityBarProblems } from './utility-bar.js';

interface Checked {
  readonly kind: DesignKind;
  readonly name: string;
  readonly label: string;
  readonly body: JsonObject;
}

/** What the Builder shows beside a design it saves, for the kinds that have more to say than the save itself. */
export async function problemsOf(deps: BuilderDeps, ctx: RunContext, { kind, name, label, body }: Checked, version = 0): Promise<readonly DesignProblem[]> {
  if (kind === 'flow') {
    const shape = shapeProblems(body);
    return shape.length > 0 ? shape : deps.automation.validate(ctx, { name, label, version, body: body as unknown as FlowBody });
  }
  if (kind === 'tab') return tabProblems(body);
  if (kind === 'app') return [...appProblems(body), ...await deps.tryOut(ctx, { kind, name, body })];
  if (kind === 'text') {
    const wrong = textProblem(name, typeof body['value'] === 'string' ? body['value'] : '');
    return wrong ? [{ severity: 'error', message: wrong, at: null }] : [];
  }
  return kind === 'page' ? pageProblems(deps, ctx, body) : deps.tryOut(ctx, { kind, name, body });
}

/** An address such as `tel:` or `mailto:` would reach somebody without the checks of the phone fields and the Email window. */
function tabProblems({ url }: JsonObject): readonly DesignProblem[] {
  const opens = url === undefined || url === null || (typeof url === 'string' && /^(https?:\/\/|\/(?!\/))/i.test(url));
  return opens ? [] : [{ severity: 'error', message: 'A tab can only open a web address (https://...) or a page of this site (/...).', at: null }];
}

/** What the strip draws for an app: one of the program's own drawings on a plain color. */
function appProblems({ icon = null, color = null }: JsonObject): readonly DesignProblem[] {
  const wrong = (message: string): DesignProblem => ({ severity: 'error', message, at: null });
  return [
    ...(icon === null || icon === '' || (typeof icon === 'string' && isIcon(icon)) ? [] : [wrong('Choose the icon of the app from the list, such as utility:package.')]),
    ...(color === null || color === '' || (typeof color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(color)) ? [] : [wrong('The color of the app is written as # and six digits, such as #0B827C.')]),
  ];
}

const LOOKED_AT = ['flow', 'report', 'dashboard', 'listView', 'object', 'quickAction', 'button'] as const;

export async function pageProblems({ platform }: BuilderDeps, ctx: RunContext, body: JsonObject): Promise<readonly DesignProblem[]> {
  if (isUtilityBar(body)) return utilityBarProblems(body);
  const page = readPage(body);
  const object = page.sobjectType ?? null;
  const known = object !== null && (await platform.records.objects(ctx)).some((o) => o.name === object);
  const fields: readonly FieldDef[] | undefined = known ? (await platform.records.describe(object, ctx)).fields : undefined;
  const names = new Map(await Promise.all(LOOKED_AT.map(async (kind) => [kind, new Set((await platform.designs.list(ctx, { kind })).map((d) => d.name))] as const)));
  const found = validatePage(page, { ...(fields && { fields }), has: (kind, name, on) => names.get(kind)!.has(name) || (on !== undefined && names.get(kind)!.has(`${on}.${name}`)) });
  return found.map((p) => ({ severity: p.level, message: p.message, at: p.identifier }));
}
