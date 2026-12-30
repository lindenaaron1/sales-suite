import { lazy } from 'react';
import { IntelligenceAction } from '../intelligence/IntelligenceAction';
import type { SalesExtensions } from './extensions';
import '../styles/own-screens.css';

const campaigns = () => import('../campaigns/MemberButtons');
const intelligence = lazy(() => import('../intelligence/IntelligencePage').then((m) => ({ default: m.IntelligencePage })));
const history = lazy(() => campaigns().then((m) => ({ default: m.HistoryButtons })));

const OWN = {
  windows: {
    Convert: lazy(() => import('../convert/ConvertWindow').then((m) => ({ default: m.ConvertAction }))),
    AddToCampaign: lazy(() => import('../campaigns/AddToCampaignWindow').then((m) => ({ default: m.AddToCampaignAction }))),
    AddToActionableList: lazy(() => import('../actionable-lists/AddToListWindow').then((m) => ({ default: m.AddToListAction }))),
    FindDup: lazy(() => import('../duplicates/FindDuplicatesWindow').then((m) => ({ default: m.FindDuplicatesAction }))),
    NewNote: lazy(() => import('../notes/NewNoteAction').then((m) => ({ default: m.NewNoteAction }))),
    IntelligenceView: IntelligenceAction,
  },
  pages: {
    'o/Lead/convert': lazy(() => import('../convert/ConvertPage').then((m) => ({ default: m.ConvertPage }))),
    'o/Lead/pipelineInspection': intelligence, 'o/Contact/pipelineInspection': intelligence, 'o/Account/pipelineInspection': intelligence,
    'o/Event/home': lazy(() => import('../calendar/CalendarPage').then((m) => ({ default: m.CalendarPage }))),
    'o/Note': lazy(() => import('../notes/NotesPage').then((m) => ({ default: m.NotesPage }))),
  },
  relatedButtons: {
    'CampaignMember.CampaignId': lazy(() => campaigns().then((m) => ({ default: m.MemberButtons }))),
    'CampaignMember.LeadId': history, 'CampaignMember.ContactId': history,
    'ActionableListMember.ActionableListId': lazy(() => import('../actionable-lists/MemberButtons').then((m) => ({ default: m.MemberButtons }))),
  },
} satisfies SalesExtensions;

/** Convert, campaigns, actionable lists, Intelligence View, Find Duplicates, Notes and the Calendar, unless something else is given. */
export const withOwnScreens = (given: SalesExtensions): SalesExtensions => ({
  ...given, windows: { ...OWN.windows, ...given.windows }, pages: { ...OWN.pages, ...given.pages }, relatedButtons: { ...OWN.relatedButtons, ...given.relatedButtons },
});
