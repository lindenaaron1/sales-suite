import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionView } from '../../../../packages/platform/src/api.js';
import type { ComponentInstance, ObjectDef } from '../../../../packages/platform/src/contracts.js';
import { ToastProvider } from '../../ui';
import type { Crm } from '../api/client';
import { CrmProvider } from '../api/context';
import { HIGHLIGHTS } from '../components/highlights';
import { PageContext, type PageScope } from '../page/context';

const PANELS = HIGHLIGHTS.map((h) => h.name);

function header(name: string, trackFeed: boolean, hidden?: 'true' | 'false'): string {
  const object: ObjectDef = { name: 'Contact', label: 'Contact', labelPlural: 'Contacts', keyPrefix: '003', custom: false, nameField: 'Name', icon: 'standard:contact', searchable: true, trackFeed };
  const component: ComponentInstance = { componentName: name, identifier: 'header', visibilityRule: null, componentInstanceProperties: hidden ? [{ name: 'hideChatterActions', value: hidden, valueList: null }] : [] };
  const page = {
    resolved: { actions: [], layout: null, compactLayout: null }, body: { flexiPageRegions: [] }, mode: 'edit', object: 'Contact', describe: { ...object, fields: [], childRelationships: [] },
    record: { id: '003000000000001AAA', object: 'Contact', values: {}, display: { Name: 'Test Person' } }, made: true, visibility: {},
  } as unknown as PageScope;
  const Draw = HIGHLIGHTS.find((h) => h.name === name)!.draw;
  return renderToStaticMarkup(
    <CrmProvider crm={{} as Crm} session={{ objects: [object], user: {} } as unknown as SessionView}>
      <ToastProvider><PageContext.Provider value={page}><Draw component={component} place={{ region: 'header', index: 0 }} /></PageContext.Provider></ToastProvider>
    </CrmProvider>,
  );
}

describe('the Follow button of a record\'s header', () => {
  it.each(PANELS)('%s: shows only for an object with a feed, and goes away with "Hide Follow/Unfollow button"', (panel) => {
    expect(header(panel, true, 'false')).toContain('Follow');
    expect(header(panel, true, 'true')).not.toContain('Follow');
    expect(header(panel, false, 'false')).not.toContain('Follow');
  });

  it('is there by default on the Highlights Panel, and not on the Dynamic Highlights Panel', () => {
    expect(PANELS.map((panel) => header(panel, true).includes('Follow'))).toEqual([true, false]);
  });
});
