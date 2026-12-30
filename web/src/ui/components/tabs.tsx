import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { moveAcross } from '../core/keys';
import { ButtonGlyph, Icon, type IconName } from '../icons/Icon';

export interface TabItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName;
  readonly disabled?: boolean;
  /** Something wrong on this tab. */
  readonly error?: boolean;
  /** Its content stays on the page while another tab is open. */
  readonly keep?: boolean;
  readonly content?: ReactNode;
}
export interface TabsProps {
  readonly tabs: readonly TabItem[];
  readonly value: string;
  readonly onChange: (id: string) => void;
  /** default: underlined. scoped: boxed, inside a card. */
  readonly variant?: 'default' | 'scoped';
  readonly label?: string;
  /** Keeps the hidden tabs' content on the page, so typed text survives a switch. */
  readonly keepMounted?: boolean;
  readonly className?: string;
}

export function Tabs({ tabs, value, onChange, variant = 'default', label, keepMounted, className }: TabsProps) {
  const id = useId();
  const refs = useRef<Array<HTMLAnchorElement | null>>([]);
  const base = variant === 'scoped' ? 'slds-tabs_scoped' : 'slds-tabs_default';
  const onKeyDown = (e: KeyboardEvent, i: number): void => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!tabs[i]!.disabled) onChange(tabs[i]!.id); return; }
    const next = moveAcross(e.key, i, tabs.length, (n) => tabs[n]?.disabled ?? false);
    if (next === null) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(tabs[next]!.id);
  };
  return (
    <div className={cx(base, className)}>
      <ul className={`${base}__nav`} role="tablist" aria-label={label}>
        {tabs.map((t, i) => {
          const on = t.id === value;
          return (
            <li key={t.id} className={cx(`${base}__item`, on && 'slds-is-active', t.error && 'slds-has-error')} title={t.label} role="presentation">
              <a ref={(el) => { refs.current[i] = el; }} className={`${base}__link`} role="tab" tabIndex={on ? 0 : -1} aria-selected={on} aria-controls={`${id}-${t.id}`} id={`${id}-${t.id}-tab`} aria-disabled={t.disabled || undefined}
                onClick={() => { if (!t.disabled) onChange(t.id); }} onKeyDown={(e) => onKeyDown(e, i)}>
                {t.icon ? <Icon name={t.icon} size="x-small" variant="inherit" className="slds-m-right_x-small" /> : null}{t.label}
              </a>
            </li>
          );
        })}
      </ul>
      {tabs.filter((t) => t.content !== undefined && (keepMounted || t.keep || t.id === value)).map((t) => (
        <div key={t.id} id={`${id}-${t.id}`} className={cx(`${base}__content`, t.id === value ? 'slds-show' : 'slds-hide')} role="tabpanel" aria-labelledby={`${id}-${t.id}-tab`}>{t.content}</div>
      ))}
    </div>
  );
}

export interface AccordionSection {
  readonly id: string;
  readonly label: string;
  /** Its content stays on the page while it is closed. */
  readonly keep?: boolean;
  readonly content: ReactNode;
  readonly actions?: ReactNode;
}
export interface AccordionProps {
  readonly sections: readonly AccordionSection[];
  readonly open: readonly string[];
  readonly onChange: (open: string[]) => void;
  /** Several sections may be open at once. */
  readonly multiple?: boolean;
}

export function Accordion({ sections, open, onChange, multiple }: AccordionProps) {
  const id = useId();
  const flip = (s: string): void => onChange(open.includes(s) ? open.filter((o) => o !== s) : multiple ? [...open, s] : [s]);
  return (
    <ul className="slds-accordion">
      {sections.map((s) => {
        const on = open.includes(s.id);
        return (
          <li key={s.id} className="slds-accordion__list-item">
            <section className={cx('slds-accordion__section', on && 'slds-is-open')}>
              <div className="slds-accordion__summary">
                <h3 className="slds-accordion__summary-heading">
                  <button type="button" aria-controls={`${id}-${s.id}`} aria-expanded={on} className="slds-button slds-button_reset slds-accordion__summary-action" onClick={() => flip(s.id)}>
                    <ButtonGlyph name={on ? 'utility:chevrondown' : 'utility:chevronright'} className="slds-accordion__summary-action-icon slds-button__icon_left" />
                    <span className="slds-accordion__summary-content" title={s.label}>{s.label}</span>
                  </button>
                </h3>
                {s.actions}
              </div>
              <div className="slds-accordion__content" id={`${id}-${s.id}`} hidden={!on}>{on || s.keep ? s.content : null}</div>
            </section>
          </li>
        );
      })}
    </ul>
  );
}

export interface SectionProps {
  readonly title: string;
  readonly open?: boolean;
  /** Without it the heading does not fold. */
  readonly onToggle?: (open: boolean) => void;
  readonly children: ReactNode;
  readonly className?: string;
}

/** A section of a record page: the grey bar with the arrow and the 20px title, its content under it. */
export function Section({ title, open = true, onToggle, children, className }: SectionProps) {
  const id = useId();
  return (
    <section className={cx('slds-section sf-section', open && 'slds-is-open', className)}>
      <h3 className="slds-section__title sf-section-bar">
        {onToggle ? (
          <button type="button" aria-controls={id} aria-expanded={open} className="slds-button slds-section__title-action" onClick={() => onToggle(!open)}>
            <ButtonGlyph name={open ? 'utility:chevrondown' : 'utility:chevronright'} className="slds-button__icon_left" />
            <span className="slds-truncate" title={title}>{title}</span>
          </button>
        ) : <span className="slds-truncate slds-p-horizontal_small" title={title}>{title}</span>}
      </h3>
      <div id={id} className="sf-section-content" hidden={!open}>{open ? children : null}</div>
    </section>
  );
}
