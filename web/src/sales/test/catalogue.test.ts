import { describe, expect, it } from 'vitest';
import { COMPONENTS } from '../../../../packages/platform/src/page-engine/index.js';
import { isIconName } from '../../ui';
import { REGISTRY } from '../page/registry';

describe('the catalogue and the screens', () => {
  it('draws every component a page can hold', () => {
    const drawnByTheirOwner = ['flexipage:column', 'flexipage:blankSpace', 'flexipage:tab', 'flexipage:accordionSection'];
    expect(COMPONENTS.filter((c) => !REGISTRY.has(c.name)).map((c) => c.name)).toEqual(drawnByTheirOwner);
  });
  it('has no component the catalogue does not know', () => {
    const known = new Set(COMPONENTS.map((c) => c.name));
    expect([...REGISTRY.keys()].filter((name) => !known.has(name))).toEqual([]);
  });
  it('uses icons that exist', () => {
    expect(COMPONENTS.filter((c) => !isIconName(c.icon)).map((c) => `${c.name}: ${c.icon}`)).toEqual([]);
  });
});
