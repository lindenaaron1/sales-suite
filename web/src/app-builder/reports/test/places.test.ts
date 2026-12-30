import { describe, expect, it } from 'vitest';
import { appFrom, fromApp } from '../places';

describe('a builder opened from an app', () => {
  const back = (href: string): string | null => appFrom(new URL(href, 'https://example.com').searchParams);
  it('leads back to that app', () => {
    expect(back(fromApp('/app-builder/reports/new-report', '/sales'))).toBe('/sales');
    expect(back(fromApp('/app-builder/reports/dashboard/Board?x=1', '/apps/Test_Orders'))).toBe('/apps/Test_Orders');
  });
  it('and to the App Builder without one, or with one that is no name', () => {
    expect(back('/app-builder/reports/new-report')).toBeNull();
    expect(back('/app-builder/reports/new-report?from=app-../x')).toBeNull();
  });
});
