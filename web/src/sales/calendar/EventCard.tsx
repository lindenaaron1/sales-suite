import { useRef } from 'react';
import { Button, Icon, Popover, iconOr, useArea } from '../../ui';
import { useObject, useSession } from '../api/context';
import { objectOfId } from '../fields/kinds';
import { useLinks } from '../nav/context';
import { useActions } from '../record/actions';
import { whenText, type Stay } from './dates';
import { titleOfItem } from './ItemButton';

export interface EventCardProps {
  readonly stay: Stay;
  readonly anchor: HTMLElement;
  /** Whose time it takes, when there is nothing else to say. */
  readonly person: string;
  readonly onClose: () => void;
}

/** The small card of an item on the calendar. */
export function EventCard({ stay, anchor, person, onClose }: EventCardProps) {
  const { timeZone } = useArea();
  const session = useSession();
  const links = useLinks();
  const { edit, remove } = useActions();
  const at = useRef<HTMLElement | null>(anchor);
  at.current = anchor;
  const { record } = stay.item;
  const object = useObject(record?.object ?? 'Event');
  const title = titleOfItem(stay);
  const about = (to: { readonly id: string; readonly name: string } | null, label: string) => {
    const of = to && objectOfId(session, to.id);
    return to && <><dt>{label}</dt><dd>{of ? <a href={links.record(of, to.id)}>{to.name || '(no name)'}</a> : to.name}</dd></>;
  };
  return (
    <Popover open anchor={at} onClose={onClose} side="right" align="start" label={title} className="dl-cal-card" footer={record && (record.mayEdit || record.mayDelete) ? (
      <div className="dl-cal-card-buttons">
        {record.mayEdit && <Button onClick={() => { onClose(); edit(record.object, record.id); }}>Edit</Button>}
        {record.mayDelete && <Button onClick={() => { onClose(); remove(record.object, record.id, record.title, 'stay'); }}>Delete</Button>}
      </div>
    ) : undefined}>
      <div className="dl-cal-card-title">
        <Icon name={iconOr(object?.icon)} size="small" />
        <h2>{record ? <a href={links.record(record.object, record.id)}>{title}</a> : title}</h2>
      </div>
      <p>{whenText(stay, timeZone)}</p>
      {record ? <dl>{about(record.who, 'Name')}{about(record.what, 'Related To')}{record.location && <><dt>Location</dt><dd>{record.location}</dd></>}</dl> : <p>{person} is not available.</p>}
    </Popover>
  );
}
