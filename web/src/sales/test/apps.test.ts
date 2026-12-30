import { describe, expect, it } from 'vitest';
import type { Design } from '../../../../packages/platform/src/contracts.js';
import { createCrm, type CrmRequest } from '../api/client';
import { linksUnder } from '../nav/links';
import { askedApp, brandOf } from '../shell/apps';

const app = (brand: unknown): Design => ({ name: 'Service', label: 'Service', body: { brand } }) as unknown as Design;
const PNG = 'data:image/png;base64,AAAA';

describe('the brand of an app', () => {
  it('is used only where the app says so', () => {
    expect(brandOf(app({ headerColor: '#7F2443', logo: PNG, shouldOverrideOrgTheme: true }))).toEqual({ color: '#7F2443', logo: PNG });
    expect(brandOf(app({ headerColor: '#7F2443', logo: PNG, shouldOverrideOrgTheme: false }))).toEqual({ color: null, logo: null });
    for (const none of [undefined, null, 'red', []]) expect(brandOf(app(none))).toEqual({ color: null, logo: null });
  });
  it('lets nothing through but a colour and a picture', () => {
    for (const headerColor of ['red', '#fff; background: url(https://example.com)', 'url(x)', 7]) expect(brandOf(app({ headerColor, shouldOverrideOrgTheme: true })).color).toBeNull();
    for (const logo of ['https://example.com/a.png', 'data:text/html;base64,AAAA', 'javascript:alert(1)', {}]) expect(brandOf(app({ logo, shouldOverrideOrgTheme: true })).logo).toBeNull();
  });
});

describe('choosing an app', () => {
  it('has an address of its own', () => {
    const href = linksUnder('/sales').app({ name: 'Plan Reviews' });
    expect(askedApp(href.slice('/sales'.length))).toBe('Plan Reviews');
    expect([askedApp('/o/Lead/list'), askedApp('/app/'), askedApp('/app/%E0%A4%A')]).toEqual([null, null, null]);
  });
  it('opens an app made in the Builder at its own address, and the others inside Sales, from either side', () => {
    for (const links of [linksUnder('/sales'), linksUnder('/apps/Bike_Shop', '/sales')]) {
      expect(links.app({ name: 'Bike_Shop', own: true })).toBe('/apps/Bike_Shop');
      expect(links.app({ name: 'Sales' })).toBe('/sales/app/Sales');
    }
    expect(linksUnder('/apps/Bike_Shop', '/sales').list('Bike__c')).toBe('/apps/Bike_Shop/o/Bike__c/list');
  });
  it('goes with the session and every page', async () => {
    const sent: string[] = [];
    let chosen: string | null = null;
    const crm = createCrm((request: CrmRequest) => { sent.push(request.path); return Promise.resolve({ data: {}, generation: null }); }, undefined, () => chosen);
    await crm.session();
    await crm.page({ type: 'home' });
    chosen = 'Service';
    await crm.session();
    await crm.page({ type: 'home' });
    await crm.page({ type: 'record', object: 'Lead', id: '00QX' });
    expect(sent).toEqual(['/session?app=Sales', '/pages/home', '/session?app=Service', '/pages/home?app=Service', '/pages/record/Lead/00QX?app=Service']);
  });
});
