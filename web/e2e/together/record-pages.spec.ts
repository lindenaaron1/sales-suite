import { expect, shot, test } from '../support/test';
import { changed, find, open, text, values, type PageBody } from './helpers';

test('"View All" opens a related list as its component has it', async ({ page }) => {
  await changed<PageBody>(page, 'page', 'Lead_Record_Page', (body) => {
    body.flexiPageRegions.find((r) => r.name === 'main')!.itemInstances.unshift({ componentInstance: { componentName: 'lst:dynamicRelatedList', identifier: 'made_up_calls', componentInstanceProperties: [
      text('parentFieldApiName', 'Record.Id'), text('relatedListApiName', 'RelatedHistoryList'), text('relatedListLabel', 'Calls so far'), text('maxRecordsToDisplay', '1'), text('relatedListDisplayType', 'ADVGRID'), text('showActionBar', 'false'),
      values('relatedListFieldAliases', ['Subject', 'Priority']), text('sortFieldAlias', '__DEFAULT__'),
    ] } });
  });
  await open(page, `/sales/r/Lead/${await find(page, 'Lead', 'Omar Reyes')}/view`);
  const card = page.locator('.dl-related', { hasText: 'Calls so far' });
  await expect(card.getByRole('columnheader', { name: 'Priority' })).toBeVisible();
  await card.getByRole('link', { name: 'View All' }).click();
  await expect(page.getByRole('heading', { name: 'Calls so far' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Priority' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Status' })).toHaveCount(0);
  await shot(page, 'view-all');
});
