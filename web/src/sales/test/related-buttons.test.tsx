import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RelatedListDef } from '../../../../packages/platform/src/api.js';
import { standardButtons, withButtons } from '../../app-builder/objects/layouts/related';
import { HistoryButtons, MemberButtons } from '../campaigns/MemberButtons';
import { hasButton } from '../shell/extensions';

const parent = { object: 'Campaign', id: 'c1' };
const list = (name: string, excludeButtons?: readonly string[]): RelatedListDef => ({ name, label: 'Campaign Members', object: 'CampaignMember', parentField: 'CampaignId', columns: [], sort: [], ...(excludeButtons && { excludeButtons }) });
const members = (off?: readonly string[]): string => renderToStaticMarkup(<MemberButtons list={list('CampaignMember.CampaignId', off)} parent={parent} />);

describe('the buttons of a related list', () => {
  it('are all there until the layout switches one off', () => {
    expect(hasButton(undefined, 'New')).toBe(true);
    expect(hasButton({ excludeButtons: ['New'] }, 'New')).toBe(false);
    expect(members()).toMatch(/Add Leads.*Add Contacts/);
    expect(members(['AddContacts'])).not.toContain('Add Contacts');
  });

  it('go by the names the layout editor offers', () => {
    const off = withButtons({ relatedList: 'CampaignMember.CampaignId' }, [], []).excludeButtons;
    expect(off).toHaveLength(standardButtons('CampaignMember.CampaignId').length);
    expect(members(off)).toBe('');
    expect(renderToStaticMarkup(<HistoryButtons list={list('CampaignMember.LeadId', withButtons({ relatedList: 'CampaignMember.LeadId' }, [], []).excludeButtons)} parent={parent} />)).toBe('');
  });
});
