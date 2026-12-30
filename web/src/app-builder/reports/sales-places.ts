import { useMemo } from 'react';
import { useNavigation } from '../../sales/nav/context';
import { BASE } from '../frame/routes';
import { fromApp, type Places } from './places';

/** Where the report screens lead in Sales, and in an app made here. */
export function useSalesPlaces(): Places {
  const { links, go } = useNavigation();
  return useMemo((): Places => ({
    inBuilder: false, home: links.home(), list: (kind) => (kind === 'report' ? links.report() : links.dashboard()), view: (kind, name, query) => `${kind === 'report' ? links.report(name) : links.dashboard(name)}${query ? `?${query}` : ''}`, record: links.record,
    // The Builder is another app with a stylesheet of its own.
    go: (href) => (href.startsWith(BASE) ? window.location.assign(fromApp(href, links.base)) : go(href)),
  }), [links, go]);
}
