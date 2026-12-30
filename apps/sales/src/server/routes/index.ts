import type { AiView } from '@sales-suite/platform/api';
import type { Core } from '../core/core.js';
import type { SalesRoute } from '../http/route.js';
import { activityRoutes } from './activity.js';
import { builderRoutesOf } from './builder.js';
import { calendarRoutes } from './calendar.js';
import { campaignRoutes } from './campaigns.js';
import { dataRoutes } from './data.js';
import { emailTemplateRoutes } from './email-templates.js';
import { flowRoutes } from './flows.js';
import { followingRoutes } from './following.js';
import { intelligenceRoutes } from './intelligence.js';
import { listRoutes } from './lists.js';
import { noteRoutes } from './notes.js';
import { programRoutes } from './program.js';
import { recordRoutes } from './records.js';
import { reportBuilderRoutes, reportRoutes } from './reports.js';
import { searchRoutes } from './search.js';
import { sessionRoutes } from './session.js';
import { subscriptionRoutes } from './subscriptions.js';
import { allHeld } from '../team/need.js';
import { teamBackupRoutes } from './team-backup.js';
import { teamOfficeRoutes } from './team-office.js';
import { teamPeopleRoutes } from './team-people.js';
import { teamRightsRoutes } from './team-rights.js';

/**
 * Every route of the server below `/api/crm`. The test of what an AI may use walks this list. Each one is asked what it
 * needs of the person before it runs; one that doesn't say stops the start.
 */
export const allRoutes = (core: Core, aiCommand: AiView['command'] = null): readonly SalesRoute[] => allHeld([
  ...sessionRoutes, ...programRoutes(aiCommand), ...recordRoutes, ...searchRoutes, ...listRoutes, ...activityRoutes, ...emailTemplateRoutes, ...flowRoutes, ...reportRoutes, ...reportBuilderRoutes, ...subscriptionRoutes,
  ...calendarRoutes, ...campaignRoutes, ...followingRoutes, ...intelligenceRoutes, ...noteRoutes, ...dataRoutes, ...teamBackupRoutes, ...teamOfficeRoutes, ...teamPeopleRoutes, ...teamRightsRoutes, ...builderRoutesOf(core),
]);
