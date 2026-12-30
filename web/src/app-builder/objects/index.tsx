import { Card, Illustration } from '../../ui';
import { useSession } from '../frame/context';
import { Frame, type SectionProps } from '../frame/Frame';
import { ObjectTriggers } from '../automations/explorer/ObjectTriggers';
import { ActionPage, ActionsPage, ButtonPage } from './actions';
import { CompactLayoutPage, CompactLayoutsPage } from './compact-layouts';
import { DependenciesPage, DependencyPage } from './dependencies';
import { FieldPage, FieldsPage, NewFieldPage } from './fields';
import { PageLayoutPage, PageLayoutsPage } from './layouts';
import { DetailsPage, LimitsPage, RecordPagesPage } from './object/Details';
import { ObjectList } from './object/ObjectList';
import { PathPage } from './path';
import { ListViewButtonsPage, SearchLayoutsPage } from './search';
import { DuplicateRulesPage, LeadConversionPage } from './record-settings';
import { ListSettingsPage } from './record-settings/ListSettings';
import { ObjectFrame, pagesOf, type ObjectPage } from './shared';
import { ValidationRulePage, ValidationRulesPage } from './validation-rules';

/** `rest`: nothing, `[object]`, `[object, 'fields']`, `[object, 'fields', name]`. The section names are in `designs/names.ts`. */
export default function Objects({ rest }: SectionProps) {
  const { objects } = useSession();
  const [name, section = 'details', item] = rest;
  if (!name) return <ObjectList />;
  const object = objects.find((o) => o.name === name);
  if (!object) return <Frame section="objects"><Card><Illustration picture="none" title="There is no such object.">Choose Objects and Fields at the left to see them all.</Illustration></Card></Frame>;

  // The page layout editor takes the whole width: it has a palette of its own.
  if (section === 'page-layouts' && item) return <PageLayoutPage key={`${name} ${item}`} object={object} name={item} />;
  const page: ObjectPage | undefined = section === 'buttons' ? 'actions' : section === 'field-dependencies' ? 'fields' : pagesOf(name).find((p) => p.id === section)?.id;
  const props = { object };
  const content = (() => {
    switch (page ? section : '') {
      case 'lead-conversion': return <LeadConversionPage />;
      case 'duplicate-rules': return <DuplicateRulesPage {...props} />;
      case 'list-settings': return <ListSettingsPage {...props} />;
      case 'details': return <DetailsPage {...props} />;
      case 'fields': return item === 'new' ? <NewFieldPage {...props} /> : item ? <FieldPage key={item} {...props} name={item} /> : <FieldsPage {...props} />;
      case 'field-dependencies': return item ? <DependencyPage key={item} {...props} name={item} /> : <DependenciesPage {...props} />;
      case 'page-layouts': return <PageLayoutsPage {...props} />;
      case 'record-pages': return <RecordPagesPage {...props} />;
      case 'actions': return item ? <ActionPage key={item} {...props} name={item} /> : <ActionsPage {...props} />;
      case 'buttons': return item ? <ButtonPage key={item} {...props} name={item} /> : <ActionsPage {...props} />;
      case 'compact-layouts': return item ? <CompactLayoutPage key={item} {...props} name={item} /> : <CompactLayoutsPage {...props} />;
      case 'limits': return <LimitsPage {...props} />;
      case 'search-layouts': return <SearchLayoutsPage {...props} />;
      case 'list-view-buttons': return <ListViewButtonsPage {...props} />;
      case 'validation-rules': return item ? <ValidationRulePage key={item} {...props} name={item} /> : <ValidationRulesPage {...props} />;
      case 'path': return <PathPage {...props} />;
      case 'flow-triggers': return <ObjectTriggers {...props} />;
      default: return <Card><Illustration picture="none" title="There is no such page.">Choose one at the left.</Illustration></Card>;
    }
  })();
  return <ObjectFrame key={name} object={object} page={page ?? 'details'}>{content}</ObjectFrame>;
}
