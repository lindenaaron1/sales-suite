import type { ReactNode } from 'react';
import { cx } from '../core/cx';
import { Icon, type IconName } from '../icons/Icon';
import { ButtonIcon } from './buttons';
import { MenuButton, type MenuEntry } from './menu';

export interface HighlightField { readonly id: string; readonly label: string; readonly value: ReactNode }

export interface RecordHeaderProps {
  readonly icon: IconName;
  /** "Lead", small above the name. */
  readonly objectLabel: string;
  readonly title: string;
  /** Right after the name: a small mark, such as the gold star. It stays beside the name also when that is cut off. */
  readonly afterTitle?: ReactNode;
  readonly actions?: ReactNode;
  readonly fields?: readonly HighlightField[];
}

/** The record header (highlights panel): name, buttons, and the row of the compact layout's fields. */
export function RecordHeader({ icon, objectLabel, title, afterTitle, actions, fields = [] }: RecordHeaderProps) {
  return (
    <div className="sf-highlights">
      <div className={cx('slds-page-header slds-page-header_record-home', fields.length === 0 && 'sf-highlights_slim')}>
        <div className="slds-page-header__row">
          <div className="slds-page-header__col-title">
            <div className="slds-media slds-media_center">
              <div className="slds-media__figure"><Icon name={icon} className="slds-page-header__icon sf-round-icon" /></div>
              <div className="slds-media__body sf-highlights-name">
                <h1><span className="sf-object-label">{objectLabel}</span><span className="sf-title-line"><span className="sf-record-name slds-truncate" title={title}>{title}</span>{afterTitle}</span></h1>
              </div>
            </div>
          </div>
          {actions ? <div className="slds-page-header__col-actions"><div className="slds-page-header__controls">{actions}</div></div> : null}
        </div>
      </div>
      {fields.length > 0 ? (
        <dl className="sf-highlights-fields">
          {fields.map((f) => <div key={f.id} className="sf-highlights-field"><dt title={f.label}><span className="slds-truncate">{f.label}</span></dt><dd>{f.value}</dd></div>)}
        </dl>
      ) : null}
    </div>
  );
}

export interface ListHeaderProps {
  readonly icon?: IconName;
  /** "Leads", small above the list's name; the narrow list of a split view leaves it out. */
  readonly objectLabel?: string;
  readonly title: string;
  /** The list picker. Pass entries for the plain menu, or `picker` to draw your own around the name. */
  readonly lists?: readonly MenuEntry[];
  readonly picker?: (name: ReactNode) => ReactNode;
  readonly pinned?: boolean;
  readonly onPin?: () => void;
  /** "50+ items • Sorted by Company • ..." */
  readonly status?: ReactNode;
  readonly actions?: ReactNode;
  /** The search box and the icon buttons at the right of the second row. */
  readonly controls?: ReactNode;
}

/** The header of the Reports and Dashboards tabs: no icon, the count under the name, and the search box beside the buttons. */
export function HomeHeader({ objectLabel, title, status, search, actions }: { readonly objectLabel: string; readonly title: string; readonly status?: ReactNode; readonly search?: ReactNode; readonly actions?: ReactNode }) {
  return (
    <div className="sf-home-header">
      <div className="sf-home-header-name">
        <nav aria-label="Object" className="sf-object-label">{objectLabel}</nav>
        <h1 className="slds-truncate" title={title}>{title}</h1>
        <p role="status">{status}</p>
      </div>
      {search}
      {actions ? <div className="slds-button-group" role="group">{actions}</div> : null}
    </div>
  );
}

/** The header of a list page. */
export function ListHeader({ icon, objectLabel, title, lists, picker, pinned, onPin, status, actions, controls }: ListHeaderProps) {
  const name = <h1 className={cx('sf-list-title slds-truncate', onPin && 'sf-list-title_view')} title={title}>{title}</h1>;
  return (
    <div className="slds-page-header slds-page-header_object-home sf-list-header">
      <div className="slds-page-header__row">
        <div className="slds-page-header__col-title">
          <div className="slds-media slds-media_center">
            {icon ? <div className="slds-media__figure"><Icon name={icon} className="slds-page-header__icon sf-round-icon" /></div> : null}
            <div className="slds-media__body">
              {objectLabel ? <nav aria-label="Object" className="sf-object-label">{objectLabel}</nav> : null}
              <div className="sf-list-title-row">
                {picker ? picker(name) : lists ? <MenuButton title={name} icon="utility:down" variant="bare" align="start" label="Select a List View" items={lists} width="medium" /> : name}
                {onPin ? <ButtonIcon icon={pinned ? 'utility:pinned' : 'utility:pin'} variant="border-filled" size="small" className="sf-list-pin" label={pinned ? 'This list is pinned.' : 'Pin this list view.'} selected={undefined} onClick={onPin} disabled={pinned} /> : null}
              </div>
            </div>
          </div>
        </div>
        {actions ? <div className="slds-page-header__col-actions"><div className="slds-page-header__controls">{actions}</div></div> : null}
      </div>
      {status || controls ? (
        <div className="slds-page-header__row sf-list-second-row">
          <div className="slds-page-header__col-meta"><p className="slds-page-header__meta-text sf-list-status" role="status">{status}</p></div>
          {controls ? <div className="sf-list-controls">{controls}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
