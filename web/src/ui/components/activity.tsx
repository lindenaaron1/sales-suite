import { useId, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { ButtonGlyph, Icon, type IconName } from '../icons/Icon';
import { MenuButton, type MenuEntry } from './menu';
import { Checkbox } from './choice';

export type ActivityKind = 'call' | 'email' | 'event' | 'task';
const KIND_ICON: Record<ActivityKind, IconName> = { call: 'standard:log_a_call', email: 'standard:email', event: 'standard:event', task: 'standard:task' };

export interface TimelineItemProps {
  readonly kind: ActivityKind;
  readonly subject: string;
  readonly href?: string;
  readonly onOpen?: () => void;
  /** "Dec 15", at the right. */
  readonly date: string;
  readonly overdue?: boolean;
  /** "You logged a call" */
  readonly line?: ReactNode;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly actions?: readonly MenuEntry[];
  /** An open task: a box that completes it. */
  readonly completed?: boolean;
  readonly onComplete?: (done: boolean) => void;
  /** Shown when expanded: comments and fields. */
  readonly children?: ReactNode;
}

/** One line of the activity timeline: icon on the line, arrow, subject, date, menu, and the details under it. */
export function TimelineItem({ kind, subject, href, onOpen, date, overdue, line, expanded, onToggle, actions, completed, onComplete, children }: TimelineItemProps) {
  const id = useId();
  return (
    <li>
      <div className={cx('slds-timeline__item_expandable', expanded && 'slds-is-open', `slds-timeline__item_${kind}`)}>
        <span className="slds-assistive-text">{kind}</span>
        <div className="slds-media">
          <div className="slds-media__figure">
            <button type="button" className="slds-button slds-button_icon" title={`${expanded ? 'Hide' : 'Show'} details for ${subject}`} aria-controls={id} aria-expanded={expanded} onClick={onToggle}>
              <ButtonGlyph name="utility:switch" className="slds-timeline__details-action-icon" /><span className="slds-assistive-text">{expanded ? 'Hide' : 'Show'} details for {subject}</span>
            </button>
            <Icon name={KIND_ICON[kind]} size="small" className="slds-timeline__icon" />
          </div>
          <div className="slds-media__body">
            <div className="slds-grid slds-grid_align-spread slds-timeline__trigger">
              <div className="slds-grid slds-grid_vertical-align-center slds-truncate_container_75 slds-no-space">
                {onComplete ? <Checkbox label={`Mark ${subject} complete`} hideLabel checked={completed ?? false} onChange={onComplete} /> : null}
                <h3 className="slds-truncate" title={subject}><a href={href ?? '#'} className={cx(completed && 'sf-done')} onClick={(e) => { if (onOpen) { e.preventDefault(); onOpen(); } else if (!href) e.preventDefault(); }}>{subject}</a></h3>
              </div>
              <div className="slds-timeline__actions slds-timeline__actions_inline">
                <p className={cx('slds-timeline__date', overdue && 'slds-text-color_error')}>{date}</p>
                {actions?.length ? <MenuButton icon="utility:down" size="x-small" label={`More options for ${subject}`} items={actions} /> : null}
              </div>
            </div>
            {line ? <p className="slds-m-horizontal_xx-small slds-text-color_weak">{line}</p> : null}
            {expanded && children ? <article className="slds-box slds-timeline__item_details slds-m-top_x-small slds-m-horizontal_xx-small" id={id}>{children}</article> : null}
          </div>
        </div>
      </div>
    </li>
  );
}

export interface TimelineGroupProps {
  readonly title: string;
  /** "This Month", at the right. */
  readonly note?: string;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly empty?: ReactNode;
  readonly children?: ReactNode;
}

/** "Upcoming & Overdue" or a month, with its items. */
export function TimelineGroup({ title, note, open, onToggle, empty, children }: TimelineGroupProps) {
  const id = useId();
  return (
    <section className="sf-timeline-group">
      <h3 className="sf-timeline-bar">
        <button type="button" className="slds-button" aria-expanded={open} aria-controls={id} onClick={() => onToggle(!open)}><ButtonGlyph name={open ? 'utility:chevrondown' : 'utility:chevronright'} className="slds-button__icon_left" />{title}</button>
        {note ? <span>{note}</span> : null}
      </h3>
      <div id={id} hidden={!open}>{open ? (children ? <ul className="slds-timeline">{children}</ul> : <div className="sf-timeline-empty">{empty}</div>) : null}</div>
    </section>
  );
}
