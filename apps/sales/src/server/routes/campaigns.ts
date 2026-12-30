import { addToActionableList } from '../campaigns/actionable-lists.js';
import { addMembers, removeMembers, setMemberStatus } from '../campaigns/members.js';
import { routesFor } from '../http/route.js';

export const campaignRoutes = routesFor('page', [
  { method: 'POST', path: '/campaigns/:id/members', need: 'in', run: (call) => addMembers(call, call.params.id('id')) },
  { method: 'POST', path: '/campaigns/:id/members/status', need: 'in', run: (call) => setMemberStatus(call, call.params.id('id')) },
  { method: 'POST', path: '/campaigns/:id/members/remove', need: 'in', run: (call) => removeMembers(call, call.params.id('id')) },
  { method: 'POST', path: '/actionable-lists/:id/members', need: 'in', run: (call) => addToActionableList(call, call.params.id('id')) },
]);
