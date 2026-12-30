import { useRef, useState } from 'react';
import type { TimelineItem } from '../../../../packages/platform/src/api.js';
import { ButtonIcon, formatDate, formatDateTime, Popover, useArea } from '../../ui';
import { useCrm, useLoad } from '../api/context';
import { Answer } from '../ui/Stencil';

const Line = ({ title, item }: { readonly title: string; readonly item: TimelineItem | undefined }) => {
  const { timeZone } = useArea();
  const at = item?.at ? (item.at.length === 10 ? formatDate(item.at) : formatDateTime(item.at, timeZone)) : 'No date';
  return <><dt>{title}</dt><dd>{item ? <>{item.subject}<div className="dl-none">{at}</div></> : <span className="dl-none">None</span>}</dd></>;
};

/** What is next and what was last, without leaving the list. */
export function ActivityPeek({ id, name }: { readonly id: string; readonly name: string }) {
  const crm = useCrm();
  const button = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const timeline = useLoad(open ? id : null, () => crm.activities(id, { filter: 'all' }));
  return (
    <span ref={button}>
      <ButtonIcon icon="utility:preview" size="small" variant="bare" label={`View Activity: ${name}`} onClick={() => setOpen(!open)} />
      {open && (
        <Popover open anchor={button} side="right" title="Activity" onClose={() => setOpen(false)}>
          <Answer of={timeline}>{({ upcoming, past }) => <dl className="dl-pairs"><Line title="Next" item={upcoming[0]} /><Line title="Last" item={past[0]?.items[0]} /></dl>}</Answer>
        </Popover>
      )}
    </span>
  );
}
