import type { ReactNode } from 'react';
import { VerticalNavigation, type IconName, type VerticalNavItem } from '../../ui';
import { useGo } from './leave';
import { pathTo, type SectionId } from './routes';
import { PlainLink, Shell } from './Shell';

/** What each part of the Builder gets: the rest of the address, after its own name. */
export interface SectionProps {
  readonly rest: readonly string[];
}

const ITEMS: readonly { readonly id: SectionId; readonly label: string; readonly icon: IconName }[] = [
  { id: 'pages', label: 'Pages', icon: 'utility:page' },
  { id: 'objects', label: 'Objects and Fields', icon: 'utility:database' },
  { id: 'list-views', label: 'List Views', icon: 'utility:list' },
  { id: 'automations', label: 'Automations', icon: 'utility:flow' },
  { id: 'texts', label: 'Texts', icon: 'utility:text_template' },
  { id: 'reports', label: 'Reports and Dashboards', icon: 'utility:chart' },
  { id: 'apps', label: 'Apps', icon: 'utility:apps' },
  { id: 'data', label: 'Data', icon: 'utility:upload' },
];
const AFTER: readonly { readonly id: SectionId; readonly label: string; readonly icon: IconName }[] = [
  { id: 'history', label: 'History', icon: 'utility:clock' },
  { id: 'bin', label: 'Bin', icon: 'utility:delete' },
];

/** The Builder's own pages: the menu at the left, the page beside it. The editors take the whole screen instead. */
export function Frame({ section, children }: { readonly section: SectionId | null; readonly children: ReactNode }) {
  const go = useGo();
  const item = ({ id, label, icon }: (typeof ITEMS)[number]): VerticalNavItem => ({ id, label, icon, href: pathTo(id) });
  const side = (
    <>
      <PlainLink className="lb-side-title" to={pathTo()} current={section === null}>App Builder</PlainLink>
      <VerticalNavigation label="App Builder" current={section} onSelect={(id) => go(pathTo(id as SectionId))}
        sections={[{ id: 'build', items: ITEMS.map(item) }, { id: 'after', label: 'Changes', items: AFTER.map(item) }]} />
    </>
  );
  return <Shell side={side}>{children}</Shell>;
}
