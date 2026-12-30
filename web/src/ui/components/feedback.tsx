import { useState, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { initials } from '../format';
import { Icon, type IconName } from '../icons/Icon';
import tasksUrl from '../vendor/pictures/empty-tasks.svg?url&no-inline';
import eventsUrl from '../vendor/pictures/empty-events.svg?url&no-inline';
import helpUrl from '../vendor/pictures/empty-help.svg?url&no-inline';

export interface SpinnerProps {
  readonly size?: 'xx-small' | 'x-small' | 'small' | 'medium' | 'large';
  readonly variant?: 'default' | 'brand' | 'inverse';
  readonly label?: string;
  /** Covers the nearest positioned parent with a light veil. */
  readonly cover?: boolean;
}

export function Spinner({ size = 'medium', variant = 'brand', label = 'Loading', cover }: SpinnerProps) {
  const dots = (
    <div role="status" className={cx('slds-spinner', `slds-spinner_${size}`, variant !== 'default' && `slds-spinner_${variant}`, !cover && 'slds-spinner_inline')}>
      <span className="slds-assistive-text">{label}</span><div className="slds-spinner__dot-a" /><div className="slds-spinner__dot-b" />
    </div>
  );
  return cover ? <div className="slds-spinner_container">{dots}</div> : dots;
}

const PICTURES = { tasks: tasksUrl, events: eventsUrl, assistant: helpUrl } as const;

export interface IllustrationProps {
  readonly picture?: keyof typeof PICTURES | 'none';
  readonly title?: string;
  readonly children?: ReactNode;
  readonly size?: 'small' | 'large';
  readonly action?: ReactNode;
}

/** An empty state: a picture, a heading and a line of text. */
export function Illustration({ picture = 'tasks', title, children, size = 'small', action }: IllustrationProps) {
  return (
    <div className={cx('slds-illustration sf-illustration', `slds-illustration_${size}`)}>
      {picture === 'none' ? null : <img src={PICTURES[picture]} alt="" className="sf-illustration-picture" />}
      <div className="slds-text-longform">
        {title ? <h3 className="slds-text-heading_medium">{title}</h3> : null}
        {children ? <p className="slds-text-body_regular">{children}</p> : null}
        {action}
      </div>
    </div>
  );
}

export interface ProgressIndicatorProps {
  readonly steps: ReadonlyArray<{ readonly id: string; readonly label: string; readonly error?: boolean }>;
  readonly current: string;
  /** Lets the person go back to a finished step. */
  readonly onStep?: (id: string) => void;
  /** Shows each step's words under its dot (the Path wizard). */
  readonly showLabels?: boolean;
}

/** The dots joined by a line in a window with several steps. */
export function ProgressIndicator({ steps, current, onStep, showLabels }: ProgressIndicatorProps) {
  const at = steps.findIndex((s) => s.id === current);
  const share = steps.length > 1 ? (Math.max(at, 0) / (steps.length - 1)) * 100 : 0;
  return (
    <div className={cx('slds-progress sf-progress', showLabels && 'sf-progress_labels')}>
      <ol className="slds-progress__list">
        {steps.map((s, i) => {
          const done = i < at;
          const state = s.error ? 'Error' : done ? 'Completed' : i === at ? 'Active' : 'Not started';
          return (
            <li key={s.id} className={cx('slds-progress__item', done && 'slds-is-completed', i === at && 'slds-is-active', s.error && 'slds-has-error')} aria-current={i === at ? 'step' : undefined}>
              <button type="button" className={cx('slds-button slds-progress__marker', (done || s.error) && 'slds-button_icon slds-progress__marker_icon')} title={s.label} disabled={!onStep || !done} onClick={() => onStep?.(s.id)}>
                {done || s.error ? <Icon name={s.error ? 'utility:error' : 'utility:success'} size="x-small" variant="inherit" /> : null}
                <span className="slds-assistive-text">{s.label} - {state}</span>
              </button>
              {showLabels ? <span className="sf-progress-label" aria-hidden="true">{s.label}</span> : null}
            </li>
          );
        })}
      </ol>
      <ProgressBar value={share} label="Progress" thin />
    </div>
  );
}

export function ProgressBar({ value, label, thin, tone = 'brand' }: { readonly value: number; readonly label: string; readonly thin?: boolean; readonly tone?: 'brand' | 'success' }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cx('slds-progress-bar', thin ? 'slds-progress-bar_x-small' : 'slds-progress-bar_circular')} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} aria-label={label}>
      <span className={cx('slds-progress-bar__value', tone === 'success' && 'slds-progress-bar__value_success')} style={{ width: `${v}%` }} />
    </div>
  );
}

export function Badge({ children, tone = 'default', icon }: { readonly children: ReactNode; readonly tone?: 'default' | 'inverse' | 'lightest' | 'success' | 'warning' | 'error'; readonly icon?: IconName }) {
  const cls = { default: '', inverse: 'slds-badge_inverse', lightest: 'slds-badge_lightest', success: 'slds-theme_success', warning: 'slds-theme_warning', error: 'slds-theme_error' }[tone];
  return <span className={cx('slds-badge', cls)}>{icon ? <Icon name={icon} size="xx-small" variant="inherit" className="slds-badge__icon slds-badge__icon_left" /> : null}{children}</span>;
}

export interface PillProps {
  readonly label: string;
  readonly icon?: IconName;
  readonly href?: string;
  readonly onRemove?: () => void;
  readonly error?: boolean;
}
export function Pill({ label, icon, href, onRemove, error }: PillProps) {
  return (
    <span className={cx('slds-pill', href && 'slds-pill_link', error && 'slds-has-error')}>
      {icon ? <Icon name={icon} size="x-small" className="slds-pill__icon_container" /> : null}
      {href ? <a href={href} className="slds-pill__action" title={label}><span className="slds-pill__label">{label}</span></a> : <span className="slds-pill__label" title={label}>{label}</span>}
      {onRemove ? <button type="button" className="slds-button slds-button_icon slds-pill__remove" title="Remove" onClick={onRemove}><Icon name="utility:close" size="x-small" variant="inherit" /><span className="slds-assistive-text">Remove {label}</span></button> : null}
    </span>
  );
}

export interface AvatarProps {
  readonly name: string;
  readonly src?: string;
  readonly size?: 'x-small' | 'small' | 'medium' | 'large';
  readonly shape?: 'circle' | 'square';
  /** Shown when there is no picture; without it the initials. */
  readonly fallbackIcon?: IconName;
}
export function Avatar({ name, src, size = 'medium', shape = 'circle', fallbackIcon }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={cx('slds-avatar', `slds-avatar_${size}`, shape === 'circle' && 'slds-avatar_circle')} title={name}>
      {src && !broken ? <img src={src} alt={name} onError={() => setBroken(true)} />
        : fallbackIcon ? <Icon name={fallbackIcon} title={name} />
        : <abbr className="slds-avatar__initials sf-avatar-initials" title={name}>{initials(name)}</abbr>}
    </span>
  );
}
