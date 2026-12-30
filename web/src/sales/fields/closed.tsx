import { Icon } from '../../ui';

/** What the server writes in the place of a name, when a lookup leads to a record that is out of the person's reach. */
export const CLOSED = "A record you can't open";
export const isClosed = (text: string | null | undefined): boolean => text === CLOSED;

/** Grey words with a lock, and no link: there is nothing to open. */
export const Closed = () => <span className="dl-closed"><Icon name="utility:lock" size="xx-small" />{CLOSED}</span>;
