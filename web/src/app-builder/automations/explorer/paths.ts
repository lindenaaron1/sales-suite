import { pathTo } from '../../frame/routes';

/** The hyphen keeps it apart from every flow: an API name has none. */
export const EXPLORER = 'trigger-explorer';
export const explorerPath = (object?: string): string => pathTo('automations', EXPLORER, ...(object ? [object] : []));
/** On the server. */
export const TRIGGERS = '/builder/flows/triggers';
