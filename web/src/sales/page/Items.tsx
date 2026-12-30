import { Component, useMemo, type ErrorInfo, type ReactNode } from 'react';
import type { ComponentInstance, VisibilityRule } from '../../../../packages/platform/src/contracts.js';
import { componentNamed, isSwitchedOn, isVisible, regionNamed, type FieldSpot, type PageItem } from '../../../../packages/platform/src/page-engine/index.js';
import { Card, iconOr, InlineAlert } from '../../ui';
import { usePage, type PageScope } from './context';
import type { EditedRegion } from './types';

/** One broken component never takes the page with it. */
export class Guard extends Component<{ readonly label: string; readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.label} could not be shown.`, error, info.componentStack);
  }
  override render(): ReactNode {
    return this.state.failed ? <InlineAlert variant="error">{this.props.label} could not be shown. Refresh the page to try again.</InlineAlert> : this.props.children;
  }
}

export const shows = (page: PageScope, rule: VisibilityRule | null): boolean => page.mode === 'edit' || isVisible(rule, page.visibility);

export const showsComponent = (page: PageScope, component: ComponentInstance): boolean => page.mode === 'edit' || (isSwitchedOn(component) && isVisible(component.visibilityRule, page.visibility));

export function PageComponent({ component, region, index }: { readonly component: ComponentInstance; readonly region: string; readonly index: number }) {
  const page = usePage();
  if (!showsComponent(page, component)) return null;
  const def = componentNamed(component.componentName) ?? null;
  const known = page.registry.get(component.componentName);
  const place = { region, index };
  if (page.mode === 'run') {
    if (!known) return null;
    const Draw = known.draw;
    return <Guard label={def?.label ?? component.componentName}><div className="dl-component" data-component={component.componentName}><Draw component={component} place={place} /></div></Guard>;
  }
  const label = def?.label ?? component.componentName;
  const Draw = known?.draw;
  const drawn = (
    // A property that was just changed may repair a component that failed.
    <Guard key={JSON.stringify(component.componentInstanceProperties)} label={label}>
      <div className="dl-component" data-component={component.componentName} inert={!known?.holds}>
        {Draw ? <Draw component={component} place={place} /> : def ? <Card title={label} icon={iconOr(def.icon)}>{def.description}</Card> : <InlineAlert variant="warning">{label} is not available any more.</InlineAlert>}
      </div>
    </Guard>
  );
  return <>{page.hooks.component?.({ component, def, place }, drawn) ?? drawn}</>;
}

/** The components of a region, a tab or a section, under each other. */
export function Items({ name, label, kind, owner = null }: Omit<EditedRegion, 'items' | 'owner'> & { readonly owner?: ComponentInstance | null }) {
  const page = usePage();
  const items: readonly PageItem[] = regionNamed(page.body, name)?.itemInstances ?? [];
  const drawn = items.flatMap((item, index) => (item.componentInstance ? [<PageComponent key={item.componentInstance.identifier} component={item.componentInstance} region={name} index={index} />] : []));
  if (page.mode === 'edit' && page.hooks.region) return <>{page.hooks.region({ name, label, kind, owner, items }, drawn)}</>;
  return <div className="dl-stack">{drawn}</div>;
}

export interface FieldItemsProps {
  readonly name: string;
  readonly label: string;
  readonly owner: ComponentInstance;
  readonly spots: readonly FieldSpot[];
  readonly draw: (spot: FieldSpot) => ReactNode;
  readonly labelOf: (field: string) => string;
}

/** The fields of one column, each through the Builder's hooks while editing. */
export function FieldItems({ name, label, owner, spots, draw, labelOf }: FieldItemsProps) {
  const page = usePage();
  const items = useMemo(() => regionNamed(page.body, name)?.itemInstances ?? [], [page.body, name]);
  if (page.mode === 'run') return <>{spots.filter((s) => shows(page, s.visibilityRule)).map((s) => <div key={s.identifier} className="dl-field-spot">{draw(s)}</div>)}</>;
  const drawn = items.map((item, index) => {
    const id = item.fieldInstance?.identifier ?? item.componentInstance?.identifier ?? String(index);
    const spot = spots.find((s) => s.identifier === id);
    if (!spot) return null;
    const field = <div className="dl-field-spot" inert>{draw(spot)}</div>;
    const place = { region: name, index };
    const wrapped = item.fieldInstance
      ? page.hooks.field?.({ field: item.fieldInstance, spot, label: labelOf(spot.field), place }, field)
      : item.componentInstance && page.hooks.component?.({ component: item.componentInstance, def: componentNamed(item.componentInstance.componentName) ?? null, place }, field);
    return <div key={id}>{wrapped ?? field}</div>;
  });
  return <>{page.hooks.region ? page.hooks.region({ name, label, kind: 'fields', owner, items }, drawn) : drawn}</>;
}
