/** The date ranges of the activity timeline. */
export const TIMELINE_RANGES = [['all', 'All time'], ['last7', 'Last 7 days'], ['next7', 'Next 7 days'], ['last30', 'Last 30 days'], ['months2', 'Within 2 months'], ['months6', 'Last 6 months']] as const;
export type TimelineRange = (typeof TIMELINE_RANGES)[number][0];

/** What a line of the timeline can show when it is opened. The timeline loads exactly these fields. */
export const TASK_DETAILS = [
  ['WhoId', 'Name'], ['WhatId', 'Related To'], ['Priority', 'Priority'], ['Status', 'Status'], ['ActivityDate', 'Due Date'], ['Type', 'Type'], ['OwnerId', 'Assigned To'],
  ['CallType', 'Call Type'], ['CompletedDateTime', 'Completed Date'], ['CreatedDate', 'Created Date'], ['Description', 'Comments'],
] as const;
export const EVENT_DETAILS = [
  ['StartDateTime', 'Start'], ['EndDateTime', 'End'], ['Location', 'Location'], ['WhoId', 'Name'], ['WhatId', 'Related To'], ['Type', 'Type'], ['OwnerId', 'Assigned To'], ['CreatedDate', 'Created Date'], ['Description', 'Description'],
] as const;
