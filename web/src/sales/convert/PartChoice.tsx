import type { ReactNode } from 'react';
import { Icon, RadioGroup, type IconName } from '../../ui';
import type { Choice } from './form';

export interface Match { readonly id: string; readonly title: string; readonly detail: string; readonly href: string }

export interface PartChoiceProps {
  /** "Account" */
  readonly label: string;
  readonly icon: IconName;
  readonly choice: Choice;
  readonly onChange: (choice: Choice) => void;
  readonly matches: readonly Match[];
  /** The name of the new one. */
  readonly create: ReactNode;
  /** Finds one that is not among the matches. */
  readonly search?: ReactNode;
  readonly error?: string;
  readonly disabled?: boolean;
  readonly children?: ReactNode;
}

/** One of the three records a lead becomes: a new one at the left, one that is there already at the right. */
export function PartChoice({ label, icon, choice, onChange, matches, create, search, error, disabled = false, children }: PartChoiceProps) {
  const existing = choice.mode === 'existing';
  const count = matches.length === 1 ? `1 ${label} Match` : `${matches.length || 'No'} ${label} Matches`;
  const mode = (value: Choice['mode'], text: string) => (
    <RadioGroup label={text} hideLabel disabled={disabled} options={[{ value, label: text }]} value={choice.mode === value ? value : null} onChange={(next) => onChange({ ...choice, mode: next, id: next === 'existing' ? choice.id ?? matches[0]?.id ?? null : choice.id })} />
  );
  return (
    <section className="dl-convert-part" aria-label={label}>
      <h3><Icon name={icon} size="small" />{label}</h3>
      <div className="dl-convert-sides">
        <div className={existing ? 'dl-convert-side dl-convert-side_off' : 'dl-convert-side'}>{mode('new', 'Create New')}{create}</div>
        <span className="dl-convert-or" aria-hidden="true">- OR -</span>
        <div className={existing ? 'dl-convert-side' : 'dl-convert-side dl-convert-side_off'}>
          {mode('existing', 'Choose Existing')}
          <p className="dl-none">{count}</p>
          {matches.length > 0 && (
            <ul className="dl-convert-matches">
              {matches.map((m) => (
                <li key={m.id}>
                  <RadioGroup label={m.title} hideLabel disabled={disabled} options={[{ value: m.id, label: m.title }]} value={existing ? choice.id : null} onChange={(id) => onChange({ ...choice, mode: 'existing', id })} />
                  <span className="dl-none slds-truncate" title={m.detail}>{m.detail}</span>
                  <a href={m.href} target="_blank" rel="opener">View</a>
                </li>
              ))}
            </ul>
          )}
          {search}
          {existing && error && <div className="dl-error" role="alert">{error}</div>}
        </div>
      </div>
      {children}
    </section>
  );
}
