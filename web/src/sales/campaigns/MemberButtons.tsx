import { useState } from 'react';
import { MANAGE_COLUMNS } from '../../../../packages/platform/src/page-engine/index.js';
import { ActionBar, Button } from '../../ui';
import { useButtonText } from '../api/context';
import { hasButton, type RelatedButtonsProps } from '../shell/extensions';
import { AddMembersWindow } from './AddMembersWindow';
import { AddToCampaignWindow } from './AddToCampaignWindow';
import { ManageMembersWindow } from './ManageMembersWindow';

const ButtonWords = ({ button }: { readonly button: string }) => useButtonText()(button);

/** On a campaign's own list of members. */
export function MemberButtons({ list, parent }: RelatedButtonsProps) {
  const [open, setOpen] = useState<'Lead' | 'Contact' | 'manage' | null>(null);
  const close = (): void => setOpen(null);
  const actions = [
    { id: 'AddLeads', label: 'Add Leads', onSelect: () => setOpen('Lead') }, { id: 'AddContacts', label: 'Add Contacts', onSelect: () => setOpen('Contact') },
    { id: 'ManageMembers', label: 'Manage Campaign Members', onSelect: () => setOpen('manage') },
  ].filter((a) => hasButton(list, a.id));
  return (
    <>
      <ActionBar label="Campaign member actions" visible={2} actions={actions} />
      {open === 'manage' ? <ManageMembersWindow campaign={parent} columns={list.manageColumns ?? MANAGE_COLUMNS} onClose={close} /> : open && <AddMembersWindow object={open} campaign={parent} onClose={close} />}
    </>
  );
}

/** On the Campaign History list of a lead or a contact. */
export function HistoryButtons({ list, parent }: RelatedButtonsProps) {
  const [open, setOpen] = useState(false);
  if (!hasButton(list, 'AddToCampaign')) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}><ButtonWords button="AddToCampaign" /></Button>
      {open && <AddToCampaignWindow object={parent.object} ids={[parent.id]} onClose={() => setOpen(false)} />}
    </>
  );
}
