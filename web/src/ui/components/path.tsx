import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { moveAcross } from '../core/keys';
import { ButtonGlyph, Icon } from '../icons/Icon';
import { Button, ButtonIcon } from './buttons';

export interface PathStage {
  readonly id: string;
  readonly label: string;
  /** A closing stage: green or red once it is the current one. */
  readonly outcome?: 'won' | 'lost';
}
export interface PathProps {
  readonly stages: readonly PathStage[];
  /** The record's stage now. */
  readonly current: string;
  /** Pressed "Mark ... as Complete" or "Mark as Current ...". */
  readonly onAdvance?: (id: string) => void;
  /** Used in the button: "Mark Stage as Complete", "Mark as Current Stage". */
  readonly fieldLabel?: string;
  /** What shows under the arrows for the picked stage: key fields and guidance. Without it there is no "Show details". */
  readonly details?: (stageId: string) => ReactNode;
  readonly busy?: boolean;
}

export type StageState = 'complete' | 'current' | 'incomplete' | 'won' | 'lost';
export function stageState(stages: readonly PathStage[], current: string, i: number): StageState {
  const at = stages.findIndex((s) => s.id === current);
  if (i === at) return stages[i]!.outcome ?? 'current';
  return i < at && stages[at]?.outcome !== 'lost' ? 'complete' : 'incomplete';
}

/** The path: the row of arrows with the button at the right. Pick another arrow to look at or move to it. */
export function Path({ stages, current, onAdvance, fieldLabel = 'Status', details, busy }: PathProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const refs = useRef<Array<HTMLAnchorElement | null>>([]);
  const at = stages.findIndex((s) => s.id === current);
  const shown = picked ?? current;
  const target = picked && picked !== current ? picked : stages[at + 1]?.id;
  const onKeyDown = (e: KeyboardEvent, i: number): void => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(stages[i]!.id); return; }
    const next = moveAcross(e.key, i, stages.length);
    if (next !== null) { e.preventDefault(); refs.current[next]?.focus(); }
  };
  const tabStop = Math.max(0, stages.findIndex((s) => s.id === shown));
  return (
    <div className="slds-path sf-path">
      <div className="slds-grid slds-path__track">
        <div className="slds-grid slds-path__scroller-container">
          {details ? <ButtonIcon icon={open ? 'utility:chevrondown' : 'utility:chevronright'} variant="border-filled" label={open ? 'Hide details' : 'Show details'} className="slds-path__trigger" aria-expanded={open} onClick={() => setOpen(!open)} /> : null}
          <div className="slds-path__scroller"><div className="slds-path__scroller_inner">
            <ul className="slds-path__nav" role="listbox" aria-orientation="horizontal" aria-label={`${fieldLabel} path`}>
              {stages.map((s, i) => {
                const state = stageState(stages, current, i);
                return (
                  <li key={s.id} role="presentation" className={cx('slds-path__item', `slds-is-${state}`, s.id === shown && 'slds-is-active')}>
                    <a ref={(el) => { refs.current[i] = el; }} role="option" aria-selected={s.id === shown} tabIndex={i === tabStop ? 0 : -1} className="slds-path__link" onClick={() => setPicked(s.id)} onKeyDown={(e) => onKeyDown(e, i)}>
                      <span className="slds-path__stage"><ButtonGlyph name="utility:check" className="slds-icon_x-small" />{state === 'complete' ? <span className="slds-assistive-text">Stage Complete</span> : state === 'current' ? <span className="slds-assistive-text">Current Stage:</span> : null}</span>
                      <span className="slds-path__title">{s.label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div></div>
        </div>
        {onAdvance && target ? (
          <div className="slds-grid slds-path__action">
            <Button variant="brand" icon="utility:check" disabled={busy} className="slds-path__mark-complete" onClick={() => { onAdvance(target); setPicked(null); }}>
              {picked && picked !== current ? `Mark as Current ${fieldLabel}` : `Mark ${fieldLabel} as Complete`}
            </Button>
          </div>
        ) : null}
      </div>
      {details && open ? <div className="slds-path__content sf-path-details">{details(shown)}</div> : null}
    </div>
  );
}

export interface StageArrowsProps {
  readonly stages: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly current: string;
  /** Without it the arrows only show the stage. */
  readonly onPick?: (id: string) => void;
  readonly label?: string;
  /** How it ended, when the current stage is the last one. */
  readonly outcome?: 'won' | 'lost' | null;
}

/** Stage arrows: 32px, finished stages mint with a check mark, the current one dark, later ones light grey. */
export function StageArrows({ stages, current, onPick, label = 'Stage', outcome = null }: StageArrowsProps) {
  const at = stages.findIndex((s) => s.id === current);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  return (
    <div className="sf-stages" role="radiogroup" aria-label={label}>
      {stages.map((s, i) => (
        <button key={s.id} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={i === at} tabIndex={i === Math.max(at, 0) ? 0 : -1} disabled={!onPick && i !== at} className={cx('sf-stage', i < at && 'sf-stage_complete', i === at && 'sf-stage_current', i === at && outcome && `sf-stage_${outcome}`)}
          onClick={() => { if (i !== at) onPick?.(s.id); }}
          onKeyDown={(e) => { const n = moveAcross(e.key, i, stages.length); if (n !== null) { e.preventDefault(); refs.current[n]?.focus(); } }}>
          {i < at ? <Icon name="utility:check" size="xx-small" /> : null}<span className="slds-truncate">{s.label}</span>{i < at ? <span className="slds-assistive-text">Done</span> : null}
        </button>
      ))}
    </div>
  );
}
