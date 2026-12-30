import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ButtonIcon, cx, FormElement, Popover, useArea, useField, type FieldProps } from '../../../ui';
import type { Json, JsonObject } from '../../engine';
import { useEditor } from '../editor/context';
import type { ValueType } from '../flow';
import { fixedValue, isNumberType, isTextType, readValue } from '../model/values';
import { ResourceList, type Accepts } from './ResourceList';

const YES_NO = [{ value: 'true', label: 'True' }, { value: 'false', label: 'False' }] as const;
const ANY: Accepts = () => true;

/** Whether a resource of one type can go where another type is wanted; the engine turns numbers and dates into text by itself. */
export function fits(wanted: ValueType | null): Accepts {
  if (!wanted || wanted.type === 'any') return ANY;
  return (type) => {
    if (type.type === 'any') return true;
    if (wanted.collection !== type.collection) return false;
    if (wanted.type === 'record') return type.type === 'record' && (!wanted.object || !type.object || wanted.object === type.object);
    if (type.type === 'record') return false;
    if (isTextType(wanted.type)) return true;
    if (isNumberType(wanted.type)) return isNumberType(type.type);
    return wanted.type === type.type || (/^date/.test(wanted.type) && /^date/.test(type.type)) || isTextType(type.type);
  };
}

interface BoxProps extends FieldProps {
  readonly shown: string;
  /** Stands for a resource, not for typed words. */
  readonly isResource: boolean;
  readonly placeholder: string;
  readonly accepts: Accepts;
  readonly writable?: boolean;
  readonly elements?: boolean;
  readonly fixed?: readonly { readonly value: string; readonly label: string }[];
  readonly onResource: (path: string) => void;
  readonly onFixed?: (value: string) => void;
  /** Leaving the box with typed words. Gives back what is wrong with them. */
  readonly onTyped: (words: string) => string | null;
  readonly onClear?: () => void;
  /** Takes only resources, no typed values. */
  readonly only?: boolean;
}

/** The box itself: typed words narrow the list under it; a chosen resource shows as one piece with an x. */
function ResourceBox({ shown, isResource, placeholder, accepts, writable, elements, fixed, onResource, onFixed, onTyped, onClear, only, ...p }: BoxProps) {
  const { newResource } = useEditor();
  const [typed, setTyped] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const anchor = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const keys = useRef<((e: KeyboardEvent) => boolean) | null>(null);
  const error = p.error ?? wrong;
  const ids = useField({ ...p, error });
  useEffect(() => { setTyped(null); setWrong(null); }, [shown]);

  const done = (): void => { setOpen(false); setTyped(null); setWrong(null); };
  const leave = (): void => {
    setOpen(false);
    if (typed === null) return;
    const problem = onTyped(typed);
    setWrong(problem);
    if (problem === null) setTyped(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    // What was typed is taken before the focus moves: the next box can be off until then.
    if (e.key === 'Tab') { leave(); return; }
    if (open && keys.current?.(e)) { e.preventDefault(); return; }
    if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); } else if (e.key === 'Enter') { e.preventDefault(); leave(); }
  };
  return (
    <FormElement {...p} error={error} ids={ids}>
      <div ref={anchor} className={cx('fb-value', isResource && typed === null && 'fb-value_resource')}>
        <input ref={input} id={ids.id} className="slds-input" autoComplete="off" role="combobox" aria-expanded={open} aria-haspopup="listbox" placeholder={placeholder} disabled={p.disabled} aria-describedby={ids.describedBy} aria-invalid={ids.invalid}
          value={typed ?? shown} title={shown || undefined} readOnly={isResource && typed === null} onChange={(e) => { setTyped(e.target.value); setOpen(true); }} onFocus={() => setOpen(!p.disabled)} onClick={() => setOpen(!p.disabled)} onBlur={leave} onKeyDown={onKeyDown} />
        {isResource && !p.disabled && onClear ? <ButtonIcon icon="utility:close" label={`Clear ${p.label}`} size="small" className="fb-value-clear" onMouseDown={(e) => e.preventDefault()} onClick={() => { onClear(); done(); input.current?.focus(); }} /> : null}
      </div>
      <Popover open={open} anchor={anchor} onClose={() => setOpen(false)} side="bottom" align="start" label={`Resources for ${p.label}`} hideClose trapFocus={false} nubbin={false} className="fb-pick-window">
        <ResourceList only={only} find={typed ?? ''} accepts={accepts} writable={writable} elements={elements} keys={keys} fixed={fixed} onFixed={(v) => { onFixed?.(v); done(); }} onChoose={(path) => { onResource(path); done(); }} onNew={() => { done(); newResource(onResource); }} />
      </Popover>
    </FormElement>
  );
}

export interface ValueInputProps extends FieldProps {
  /** A value: `{ stringValue }`, `{ elementReference }`, ... */
  readonly value: Json | undefined;
  readonly onChange: (value: JsonObject | undefined) => void;
  /** The type of what the value is for; null when any will do. */
  readonly type?: ValueType | null;
  readonly choices?: readonly { readonly value: string; readonly label: string }[] | null;
  readonly accepts?: Accepts;
  /** Only resources, no typed values. */
  readonly resourceOnly?: boolean;
  readonly placeholder?: string;
}

/** "Enter value or search resources...": a fixed value of the right type, or a resource. */
export function ValueInput({ value, onChange, type = null, choices, accepts, resourceOnly = false, placeholder, ...p }: ValueInputProps) {
  const { scope } = useEditor();
  const { timeZone } = useArea();
  const given = readValue(value);
  const wanted = type?.type ?? 'string';
  const fixed = useMemo(() => (choices?.length ? choices : wanted === 'boolean' ? YES_NO : []), [choices, wanted]);
  const shown = given.kind === 'resource' ? scope.labelFor(given.path) : given.kind === 'blank' ? '' : given.kind === 'formula' ? `Formula: ${given.text}`
    : fixed.find((f) => f.value === given.text)?.label ?? given.text;
  const takes = accepts ?? fits(type);
  const typed = (words: string): string | null => {
    // As text the resource would lose its type: a date would become words that are read again.
    const path = /^\{!\s*([^{}]+?)\s*\}$/.exec(words.trim())?.[1];
    if (path && scope.resolve(path) && takes(scope.typeOf(path), path)) { onChange({ elementReference: path }); return null; }
    const match = fixed.find((f) => f.label.toLowerCase() === words.trim().toLowerCase());
    const next = resourceOnly && words !== '' ? 'Choose a resource.' : fixedValue(match?.value ?? words, wanted, timeZone);
    if (typeof next === 'string') return next;
    onChange(next);
    return null;
  };
  return (
    <ResourceBox {...p} shown={shown} isResource={given.kind === 'resource' || given.kind === 'formula'} placeholder={placeholder ?? (resourceOnly ? 'Search resources...' : 'Enter value or search resources...')} accepts={takes} only={resourceOnly}
      fixed={resourceOnly ? [] : fixed} onFixed={(v) => void typed(v)} onTyped={typed} onResource={(path) => onChange({ elementReference: path })} onClear={() => onChange(undefined)} />
  );
}

export interface ReferenceInputProps extends FieldProps {
  readonly value: string;
  readonly onChange: (path: string) => void;
  readonly accepts?: Accepts;
  readonly writable?: boolean;
  /** Also elements themselves, for "Was Visited". */
  readonly elements?: boolean;
  readonly placeholder?: string;
}

/** A box that takes only a resource: the left side of a condition, the collection of a loop, a variable to store in. */
export function ReferenceInput({ value, onChange, accepts = ANY, writable, placeholder = 'Search resources...', ...p }: ReferenceInputProps) {
  const { scope } = useEditor();
  const typed = (words: string): string | null => {
    const path = words.trim().replace(/^\{!(.*)\}$/, '$1');
    if (path === '') { onChange(''); return null; }
    if (!scope.resolve(path)) return `There is no resource "${path}".`;
    onChange(path);
    return null;
  };
  return <ResourceBox {...p} only shown={value ? scope.labelFor(value) : ''} isResource={value !== ''} placeholder={placeholder} accepts={accepts} writable={writable} onTyped={typed} onResource={onChange} onClear={() => onChange('')} />;
}
