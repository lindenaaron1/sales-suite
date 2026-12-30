/** The settings of an action whose window is a part of the program, such as the Email window. They are kept in the action's design, under `settings`. */
export interface ActionSettingDef {
  readonly name: string;
  readonly label: string;
  readonly default: string;
  readonly help?: string;
  /** Without it the setting is a text; with it, one of the field's values. */
  readonly valuesOf?: { readonly object: string; readonly field: string; readonly except?: readonly string[] };
  /** The setting is the name of an e-mail template, or empty. */
  readonly template?: true;
}

const SEND_EMAIL: readonly ActionSettingDef[] = [
  { name: 'template', label: 'E-mail template to start with', default: '', template: true, help: 'The person can still change the e-mail, or insert another template, before it is written down.' },
  { name: 'subject', label: 'Subject to start with', default: '', help: 'Left empty, the subject of the template is used.' },
];

/** The settings of an action of this type. */
export const actionSettings = (type: string): readonly ActionSettingDef[] => (type === 'SendEmail' ? SEND_EMAIL : []);

/** Every setting of an action's design; one that was never set, was left empty or can't be chosen has its first value. */
export function actionSettingsOf(body: unknown): Readonly<Record<string, string>> {
  const { type = '', settings } = (body ?? {}) as { readonly type?: string; readonly settings?: Readonly<Record<string, unknown>> };
  return Object.fromEntries(actionSettings(type).map((s) => {
    const own = settings?.[s.name];
    return [s.name, typeof own === 'string' && own.trim() !== '' && !s.valuesOf?.except?.includes(own) ? own : s.default];
  }));
}

