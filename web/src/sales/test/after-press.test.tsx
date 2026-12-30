import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { MISC } from '../components/misc';
import { afterPress } from '../page/AfterPress';
import { PageContext, type PageScope } from '../page/context';
import type { ComponentProps } from '../page/types';

const PART = afterPress(() => <p>It runs</p>);
const drawn = (mode: PageScope['mode'] = 'run', Part = PART): string => renderToStaticMarkup(<PageContext value={{ mode, hooks: {} } as unknown as PageScope}><Part {...{ component: { componentName: 'x', properties: [] } } as unknown as ComponentProps} /></PageContext>);
const opened = (openedBy: string | undefined, hasBeenActive: boolean): void => {
  vi.stubGlobal('document', { documentElement: { dataset: { openedBy } } });
  vi.stubGlobal('navigator', { userActivation: { hasBeenActive } });
};
afterEach(() => vi.unstubAllGlobals());

it('an automation on a page that another website opened waits until the person presses a button', () => {
  opened('another-site', false);
  expect(drawn()).toContain('Run it');
  expect(drawn()).not.toContain('It runs');
  expect(drawn('run', MISC.find((c) => c.name === 'flowruntime:interview')!.draw as typeof PART)).toContain('Run it');
});

it('it runs at once where the person chose the page', () => {
  opened(undefined, false);
  expect(drawn()).toBe('<p>It runs</p>');
  opened('another-site', true);
  expect(drawn()).toBe('<p>It runs</p>');
  opened('another-site', false);
  expect(drawn('edit')).toBe('<p>It runs</p>');
});
