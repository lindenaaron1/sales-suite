import type { FieldError, Json, JsonObject } from '../contracts.js';
import { store } from './advance.js';
import { choicesOf, type ScreenChoice } from './choices.js';
import type { FlowScreen, FlowScreenField, FlowValueRef } from './metadata.js';
import type { Program } from './program.js';
import { allFields } from './program.js';
import { replaceMerges } from './references.js';
import { decimalWords } from '../records/save/coerce.js';
import { NeedsLookup, type Run } from './run.js';
import { Scope } from './scope.js';
import { isConcealed, withoutHidden } from './screen-access.js';
import { partInput, type PartOutputs, type ScreenPart } from './screen-part.js';
import { partOf } from './screen-parts.js';
import { isOutputs, type FlowValue, type Frame, type Interview } from './types.js';
import { convert, isBlank, NotADate, NotANumber, toScalar } from './values.js';

export type ScreenAnswers = { readonly [component: string]: Json };

export interface RenderedScreen {
  /** The exported screen element: texts filled in, hidden components taken out. */
  readonly screen: JsonObject;
  readonly values: { readonly [component: string]: Json };
  readonly choices: { readonly [component: string]: readonly { readonly value: string; readonly label: string }[] };
  readonly canGoBack: boolean;
  readonly isLast: boolean;
}

const INPUTS = new Set(['InputField', 'LargeTextArea', 'RadioButtons', 'DropdownBox', 'MultiSelectCheckboxes', 'MultiSelectPicklist', 'PasswordField', 'ObjectProvided']);
const CHOICES = new Set(['RadioButtons', 'DropdownBox', 'MultiSelectCheckboxes', 'MultiSelectPicklist']);

/** One screen of one run: fills it in, reads the answers and checks them. */
export class ScreenStep {
  private readonly choices = new Map<string, readonly ScreenChoice[]>();
  private readonly fields: readonly FlowScreenField[];
  private readonly concealed: ReadonlySet<FlowScreenField>;

  constructor(readonly run: Run, readonly program: Program, readonly interview: Interview, readonly frame: Frame, readonly screen: FlowScreen) {
    this.fields = allFields(screen.fields);
    this.concealed = new Set(this.fields.filter((f) => isConcealed(f, program, run.user)));
  }

  private get scope(): Scope {
    return new Scope(this.run, this.program, this.interview, this.frame);
  }

  /** Runs `work` again after fetching the related records it asks for. */
  private async loaded<T>(work: () => T | Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof NeedsLookup)) throw error;
        await this.run.load([error], this.program);
      }
    }
  }

  private async loadChoices(): Promise<void> {
    for (const field of this.fields) {
      if (CHOICES.has(field.fieldType)) this.choices.set(field.name, await this.loaded(() => choicesOf(this.scope, field)));
    }
  }

  /** Default values, when the person reaches the screen by going forward. */
  async enter(): Promise<void> {
    await this.loadChoices();
    for (const field of this.fields) {
      if (!INPUTS.has(field.fieldType) && !partOf(field)) continue;
      const seen = field.name in this.frame.values;
      if (seen && field.inputsOnNextNavToAssocScrn !== 'ResetValues') continue;
      await this.loaded(() => this.setDefault(field));
    }
  }

  private async setDefault(field: FlowScreenField): Promise<void> {
    const { scope, frame } = this;
    if (field.fieldType === 'ObjectProvided') return;
    const part = partOf(field);
    if (part) {
      this.hold(field, await part.start(field, scope));
      return;
    }
    let value: FlowValue = null;
    if (field.defaultSelectedChoiceReference) value = scope.value(field.defaultSelectedChoiceReference);
    else if (field.defaultValue) value = scope.typed(field.defaultValue, this.program.typeOf(field.name));
    if (CHOICES.has(field.fieldType) && !this.isMulti(field) && !this.chosen(field, value)) value = null;
    if (value === null && field.dataType === 'Boolean') value = false;
    frame.values[field.name] = value;
  }

  /** Keeps what a component gives back, also in the variables it is told to fill. */
  private hold(field: FlowScreenField, outputs: PartOutputs): void {
    const { program, interview, frame, scope } = this;
    frame.values[field.name] = { outputs: { ...outputs } };
    for (const { name, assignToReference } of field.outputParameters ?? []) store({ program, interview, frame, scope }, assignToReference, outputs[name!] ?? null);
  }

  private held(field: FlowScreenField): PartOutputs {
    const value = this.frame.values[field.name];
    return isOutputs(value) ? value.outputs : {};
  }

  private isMulti(field: FlowScreenField): boolean {
    return field.fieldType === 'MultiSelectCheckboxes' || field.fieldType === 'MultiSelectPicklist';
  }

  private chosen(field: FlowScreenField, value: FlowValue): ScreenChoice | undefined {
    return value === null ? undefined : this.choices.get(field.name)?.find((c) => String(c.value) === String(value));
  }

  private keyOf(field: FlowScreenField): string {
    return field.name || (field.objectFieldReference ?? '');
  }

  /** The components that show, given the answers so far. A hidden section hides what is in it. */
  private async visible(): Promise<Set<FlowScreenField>> {
    const shown = new Set<FlowScreenField>();
    const visit = async (fields: readonly FlowScreenField[] | undefined): Promise<void> => {
      for (const field of fields ?? []) {
        const rule = field.visibilityRule;
        if (rule?.conditions?.length && !await this.loaded(() => this.scope.holds(rule.conditionLogic, rule.conditions))) continue;
        shown.add(field);
        await visit(field.fields);
      }
    };
    await visit(this.screen.fields);
    return shown;
  }

  /** Takes over the answers. What does not show has no value, which may hide more. */
  async answer(answers: ScreenAnswers): Promise<{ readonly shown: ReadonlySet<FlowScreenField>; readonly errors: FieldError[] }> {
    if (this.choices.size === 0) await this.loadChoices();
    const errors = new Map<FlowScreenField, FieldError>();
    const refuse = (field: FlowScreenField, message: string): void => {
      if (!errors.has(field)) errors.set(field, { field: this.keyOf(field), message, code: 'INVALID_INPUT' });
    };
    const before = { ...this.frame.values };
    let shown = await this.visible();
    for (let pass = 0; pass < 10; pass += 1) {
      for (const field of this.fields) {
        const key = this.keyOf(field);
        const part = partOf(field);
        const holds = (INPUTS.has(field.fieldType) && field.fieldType !== 'ObjectProvided') || part !== null;
        if (!shown.has(field)) {
          if (holds) this.frame.values[field.name] = null;
        } else if (key in answers && !await this.fixed(field)) {
          if (part) await this.takePart(part, field, answers[key]!, refuse);
          else this.take(field, answers[key]!, refuse);
        } else if (holds) {
          if (before[field.name] === null || before[field.name] === undefined) await this.loaded(() => this.setDefault(field));
          else this.frame.values[field.name] = before[field.name]!;
        }
      }
      const next = await this.visible();
      const same = next.size === shown.size && [...next].every((f) => shown.has(f));
      shown = next;
      if (same) break;
    }
    return { shown, errors: [...errors].filter(([f]) => shown.has(f)).map(([, e]) => e) };
  }

  private async fixed(field: FlowScreenField): Promise<boolean> {
    if (this.concealed.has(field)) return true;
    const settings = partOf(field) ? [partInput(field, 'readonly'), partInput(field, 'disabled')] : [field.isDisabled];
    return this.loaded(() => [field.isReadOnly, ...settings].some((s) => this.scope.given(s) === true));
  }

  private async takePart(part: ScreenPart, field: FlowScreenField, answer: Json, refuse: (field: FlowScreenField, message: string) => void): Promise<void> {
    const given = typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? answer : {};
    const { outputs, problem } = await this.loaded(() => part.take(field, given, this.scope));
    if (problem) refuse(field, problem);
    this.hold(field, outputs);
  }

  private take(field: FlowScreenField, answer: Json, refuse: (field: FlowScreenField, message: string) => void): void {
    const { frame, scope, program, interview } = this;
    if (field.fieldType === 'ComponentInstance') {
      if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) return;
      const outputs = Object.fromEntries(Object.entries(answer).map(([k, v]) => [k, simple(v)]));
      frame.values[field.name] = { outputs };
      for (const { name, assignToReference } of field.outputParameters ?? []) store({ program, interview, frame, scope }, assignToReference, outputs[name!] ?? null);
      return;
    }
    if (!INPUTS.has(field.fieldType)) return;
    if (CHOICES.has(field.fieldType)) {
      const picked = (this.isMulti(field) ? (Array.isArray(answer) ? answer : String(answer ?? '').split(';')) : [answer]).filter((v) => v !== null && v !== '').map(String);
      const chosen = picked.map((v) => this.chosen(field, v));
      if (chosen.some((c) => !c)) refuse(field, 'Select a valid choice.');
      const good = chosen.filter((c): c is ScreenChoice => c !== undefined);
      for (const c of this.choices.get(field.name) ?? []) frame.selected[c.name] = good.some((g) => g.name === c.name);
      frame.values[field.name] = good.length === 0 ? null : this.isMulti(field) ? good.map((c) => String(c.value)).join(';') : convert(good[0]!.value, program.typeOf(field.name), scope.timeZone);
      this.setFromChoice(field, good[0]);
      return;
    }
    const target = field.objectFieldReference ?? field.name;
    const type = program.typeOf(target);
    const given = simple(answer);
    const isText = !['double', 'currency', 'int', 'percent', 'date', 'datetime', 'time', 'boolean'].includes(type.type);
    let value = given === null || given === '' ? (isText ? '' : type.type === 'boolean' ? false : null) : given;
    if (value !== null && value !== '' && !isText) {
      if (!canBe(value, type.type, scope.timeZone)) value = null;
      else {
        const typed = toScalar(value, type.type, scope.timeZone);
        const places = type.type === 'int' ? 0 : field.scale ?? type.scale;
        value = toScalar(value, type.type, scope.timeZone, places);
        if (typeof typed === 'number' && typed !== value) refuse(field, `${decimalWords(places ?? 0)}.`);
      }
      if (value === null) refuse(field, 'Enter a valid value.');
    }
    if (field.objectFieldReference) store({ program, interview, frame, scope }, target, value);
    else frame.values[field.name] = value;
  }

  /** A record choice set can put fields of the chosen record into variables. */
  private setFromChoice(field: FlowScreenField, choice: ScreenChoice | undefined): void {
    for (const name of field.choiceReferences ?? []) {
      const set = this.program.resources.get(name);
      if (set?.kind !== 'dynamicChoiceSets') continue;
      for (const { field: from, assignToReference } of set.node.outputAssignments ?? []) {
        store({ program: this.program, interview: this.interview, frame: this.frame, scope: this.scope }, assignToReference, choice?.name === name ? choice.record?.values[from!] ?? null : null);
      }
    }
  }

  /** What the person answered, by component. */
  given(shown: ReadonlySet<FlowScreenField>): { [component: string]: FlowValue } {
    const { scope } = this;
    return Object.fromEntries([...shown].filter((f) => INPUTS.has(f.fieldType)).map((f) => [this.keyOf(f), scope.value(f.objectFieldReference ?? f.name) ?? null]));
  }

  /** What is wrong with the answers, component by component. */
  async check(shown: ReadonlySet<FlowScreenField>, wrong: readonly FieldError[]): Promise<FieldError[]> {
    const errors = [...wrong];
    for (const field of shown) {
      const key = this.keyOf(field);
      const part = partOf(field);
      if ((!INPUTS.has(field.fieldType) && !part) || this.concealed.has(field) || errors.some((e) => e.field === key)) continue;
      if (await this.missing(field, part)) {
        errors.push({ field: key, message: 'Complete this field.', code: 'REQUIRED_FIELD_MISSING' });
        continue;
      }
      const problem = part?.check ? await this.loaded(() => part.check!(field, this.held(field), this.scope)) : null;
      if (problem) {
        errors.push({ field: key, message: problem, code: 'INVALID_INPUT' });
        continue;
      }
      const rule = field.validationRule;
      const right = rule?.formulaExpression ? await this.loaded(() => this.scope.formula(rule.formulaExpression)) : true;
      if (rule && right !== true) {
        errors.push({ field: key, message: await this.loaded(() => this.scope.text(rule.errorMessage)), code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION' });
      }
    }
    return errors;
  }

  /** Required and not filled in. A component has a setting for it; `isRequired` is true on each of them in an export. */
  private async missing(field: FlowScreenField, part: ScreenPart | null): Promise<boolean> {
    if (part) return part.isEmpty(this.held(field)) && await this.loaded(() => this.scope.given(partInput(field, 'required'))) === true;
    const target = field.objectFieldReference ?? field.name;
    const def = field.objectFieldReference ? this.program.resolve(target)?.field : undefined;
    return Boolean(field.isRequired || def?.required) && this.program.typeOf(target).type !== 'boolean' && isBlank(this.scope.value(target));
  }

  async render(): Promise<RenderedScreen> {
    if (this.choices.size === 0) await this.loadChoices();
    const shown = await this.visible();
    const values: { [component: string]: Json } = {};
    const choices: { [component: string]: { value: string; label: string }[] } = {};
    const fields = await this.loaded(() => this.draw(this.screen.fields, shown, values));
    for (const field of shown) {
      if (this.choices.has(field.name) && !this.concealed.has(field)) choices[field.name] = this.choices.get(field.name)!.map((c) => ({ value: String(c.value ?? ''), label: c.label }));
    }
    const { screen } = this;
    const text = (value: string | null | undefined): string | null => (value ? this.scope.text(value) : null);
    return {
      screen: {
        name: screen.name, label: text(screen.label), showHeader: screen.showHeader !== false, showFooter: screen.showFooter !== false,
        helpText: screen.helpText ? this.html(screen.helpText) : null, allowBack: screen.allowBack !== false, allowFinish: screen.allowFinish !== false,
        allowPause: false, backButtonLabel: text(screen.backButtonLabel), nextOrFinishButtonLabel: text(screen.nextOrFinishButtonLabel), fields,
      },
      values, choices,
      canGoBack: screen.allowBack !== false && this.frame.screens.length > 0,
      isLast: !screen.connector && this.interview.frames.length === 1,
    };
  }

  private draw(fields: readonly FlowScreenField[] | undefined, shown: ReadonlySet<FlowScreenField>, values: { [component: string]: Json }): JsonObject[] {
    const { scope, program, run } = this;
    const mine = (value: FlowValue): Json => withoutHidden(value, program, run.user) as Json;
    return (fields ?? []).filter((f) => shown.has(f) && !this.concealed.has(f)).map((field) => {
      const key = this.keyOf(field);
      const out: JsonObject = { ...(structuredClone(field) as unknown as JsonObject), name: key };
      if (field.fieldText) out['fieldText'] = field.fieldType === 'DisplayText' ? this.html(field.fieldText) : scope.text(field.fieldText);
      if (field.helpText) out['helpText'] = this.html(field.helpText);
      if (field.fields) out['fields'] = this.draw(field.fields, shown, values);
      out['isReadOnly'] = scope.given(field.isReadOnly) === true;
      out['isDisabled'] = scope.given(field.isDisabled) === true;
      delete out['visibilityRule'];
      delete out['validationRule'];
      if (field.fieldType === 'ComponentInstance') {
        const shownBy = partOf(field)?.shown;
        const inputs: JsonObject = shownBy ? {} : Object.fromEntries((field.inputParameters ?? []).map((p) => [p.name, mine(scope.given(p.value))]));
        out['inputParameters'] = Object.entries(inputs).map(([name, value]) => ({ name, value: asReference(value) as unknown as Json }));
        values[key] = shownBy ? shownBy(field, this.held(field), scope) : { ...inputs, ...Object.fromEntries(Object.entries(this.held(field)).map(([name, value]) => [name, mine(value)])) };
      } else if (INPUTS.has(field.fieldType)) values[key] = (scope.value(field.objectFieldReference ?? field.name) ?? null) as Json;
      return out;
    });
  }

  /** Values merged into a text with markup are shown as they are, never as markup of their own. */
  private html(template: string, scope = this.scope): string {
    const { program } = this;
    return replaceMerges(template, (path) => {
      const resource = program.resources.get(path);
      if (resource?.kind === 'textTemplates' && !resource.node.isViewedAsPlainText) return scope.within(path, () => this.html(resource.node.text, scope));
      const shown = scope.shown(path);
      if (program.resolve(path)?.field?.htmlFormatted) return shown;
      return shown.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\n', '<br>');
    });
  }
}

function canBe(value: string | number | boolean, type: Parameters<typeof toScalar>[1], timeZone: string): boolean {
  try {
    return toScalar(value, type, timeZone) !== null;
  } catch (error) {
    if (error instanceof NotADate || error instanceof NotANumber) return false;
    throw error;
  }
}

function simple(value: Json | undefined): string | number | boolean | null {
  return value === undefined || value === null || typeof value === 'object' ? null : value;
}

function asReference(value: Json): FlowValueRef {
  if (typeof value === 'number') return { numberValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  return { stringValue: value === null ? null : typeof value === 'string' ? value : JSON.stringify(value) };
}
