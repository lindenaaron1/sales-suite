import type { DrawnComponent } from '../page/types';
import { ACTIVITIES } from './activities';
import { CHATTER } from './chatter';
import { CONTAINERS } from './containers';
import { FILES_COMPONENT } from './files';
import { HIGHLIGHTS } from './highlights';
import { HISTORY } from './history';
import { HOME } from './home';
import { LIST_CARD } from './list-card';
import { MISC } from './misc';
import { NOTES } from './notes';
import { PATH } from './path';
import { RECORD_DETAIL } from './record-detail';
import { RELATED } from './related';
import { REPORTS } from './reports';
import { WORDS } from './topics';

/** The standard components. */
export const STANDARD_COMPONENTS: readonly DrawnComponent[] = [
  ...CONTAINERS, RECORD_DETAIL, ...HIGHLIGHTS, PATH, ...RELATED, ACTIVITIES, ...CHATTER, FILES_COMPONENT, NOTES, HISTORY, ...HOME, LIST_CARD, ...MISC, ...REPORTS, ...WORDS,
];
