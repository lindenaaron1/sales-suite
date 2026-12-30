import type { ComponentDef, PropertyDef } from '../types.js';
import { EVENT_DETAILS, TASK_DETAILS, TIMELINE_RANGES } from '../timeline.js';
import { ANY, HOME, HOME_AND_APP, RECENT_NONE, RECORD, component, count, pick, prop, text, tick } from './props.js';

/** The names offered for a tab or an accordion section. `Standard.Tab.detail` is how a page keeps "Details". */
export const PART_LABELS: Readonly<Record<string, string>> = {
  'Standard.Tab.activity': 'Activity', 'Standard.Tab.chatter': 'Feed', 'Standard.Tab.collaborate': 'Collaborate', 'Standard.Tab.detail': 'Details', 'Standard.Tab.news': 'News',
  'Standard.Tab.relatedLists': 'Related', 'Standard.Tab.feed': 'Feed', 'Standard.Tab.cases': 'Cases', 'Standard.Tab.contacts': 'Contacts', 'Standard.Tab.opportunities': 'Opportunities',
  'Standard.Tab.files': 'Files', 'Standard.Tab.notes': 'Notes', 'Standard.Tab.leads': 'Leads', 'Standard.Tab.accounts': 'Accounts', 'Standard.Tab.campaigns': 'Campaigns', 'Standard.Tab.history': 'History',
};
export const partLabel = (stored: string | null | undefined): string => (stored ? PART_LABELS[stored] ?? stored : '');

const RECENT_LABELS = ['Recent Items', 'Your Recent Activity', 'Recent Accounts', 'Recent Campaigns', 'Recent Contacts', 'Recent Leads', 'Recent Opportunities', 'Recent Records', 'Recent Tasks'];
const ONCE = 'Use this component only once per page.';
const details = (name: string, label: string, from: typeof TASK_DETAILS | typeof EVENT_DETAILS, usual: readonly string[]): PropertyDef => prop(name, label, 'choiceList', { default: usual, choices: from.map(([value, field]) => ({ value, label: field })) });

/** Parts that fit on any page. */
export const GENERAL_COMPONENTS: readonly ComponentDef[] = [
  component({
    name: 'flexipage:tabset', label: 'Tabs', icon: 'standard:default', pages: ANY, cost: 60, description: 'Display a set of tabs. Each tab can hold one or more components.',
    properties: [
      text('label', 'Label', null, { help: 'A heading above the tabs.' }),
      prop('defaultTab', 'Default Tab', 'part', { dependsOn: 'tabs' }),
      prop('tabs', 'Tabs', 'parts'),
    ],
  }),
  component({ name: 'flexipage:tab', label: 'Tab', icon: 'standard:default', pages: ANY, inPalette: false, cost: 0, description: 'One tab.', properties: [prop('title', 'Tab Label', 'label', { required: true }), prop('body', 'Components', 'parts')] }),
  component({
    name: 'flexipage:accordion', label: 'Accordion', icon: 'standard:default', pages: ANY, cost: 60, description: 'Display a set of vertically stacked sections.',
    notice: 'Each section can hold one or more components. Only one section is expanded at a time.',
    properties: [
      prop('defaultSection', 'Default Expanded Section', 'part', { dependsOn: 'sections' }),
      tick('allowMultipleSectionsOpen', 'Allow Multiple Sections Open', false, { help: 'People can open more than one section at the same time.' }),
      prop('sections', 'Sections', 'parts'),
    ],
  }),
  component({ name: 'flexipage:accordionSection', label: 'Section', icon: 'standard:default', pages: ANY, inPalette: false, cost: 0, description: 'One section of an accordion.', properties: [prop('title', 'Label', 'label', { required: true }), prop('body', 'Components', 'parts')] }),
  component({
    name: 'flexipage:richText', label: 'Rich Text', icon: 'standard:display_rich_text', pages: ANY, cost: 20, description: 'Display text with formatting, links and pictures.',
    properties: [prop('richTextValue', 'Text', 'richText', { default: '' }), tick('decorate', 'Display as card', true, { help: 'Puts the text on a white card.' })],
  }),
  component({
    name: 'flexipage:filterListCard', label: 'List View', icon: 'standard:lead_list', pages: ANY, cost: 260, loadsData: true, description: 'Display a list view of an object.',
    notice: 'Too many List View components on one page can cause page performance issues. Use them sparingly.',
    properties: [
      prop('entityName', 'Object', 'object', { required: true }),
      prop('filterName', 'Filter', 'listView', { required: true, dependsOn: 'entityName' }),
      count('pageSize', 'Number of Records to Display', 3, { max: 50 }),
      tick('enableInlineEdit', 'Enable inline edit', false, { start: 'true', help: 'People can change values in the list.' }),
      tick('hideActionBar', 'Hide list view action bar', false, { help: 'Hides the buttons above the list.' }),
      tick('hideSearchBar', 'Hide search bar', true, { start: 'false', help: 'Hides the box that searches the list.' }),
    ],
  }),
  component({
    name: 'flexipage:reportChart', label: 'Report Chart', icon: 'standard:report', pages: ANY, cost: 420, loadsData: true, description: 'Display a chart from a report.',
    properties: [
      text('label', 'Label', null, { help: 'A heading above the chart. Leave it empty to show the name of the report.' }),
      prop('reportName', 'Report', 'report', { required: true }),
      prop('reportFilter', 'Filter By', 'field', { help: 'Shows only what belongs to this record: choose the field of the report to compare it with.' }),
      tick('showRefreshButton', 'Show Refresh Button', false, { start: 'true', help: 'People can refresh the chart.' }),
      prop('cacheAge', '(Deprecated) Cache Age (in minutes)', 'number', { default: '1440', min: 0, max: 1440 }),
    ],
  }),
  component({
    name: 'flexipage:dashboard', label: 'Dashboard', icon: 'standard:dashboard', pages: HOME_AND_APP, cost: 900, loadsData: true, description: 'Display a dashboard.',
    properties: [prop('dashboardName', 'Dashboard', 'dashboard', { required: true }), count('height', 'Height (in pixels)', 400, { min: 100, max: 3000 })],
  }),
  component({
    name: 'flowruntime:interview', label: 'Automation', icon: 'standard:flow', pages: ANY, cost: 320, acts: true, loadsData: true, description: 'Run an automation on the page. One without screens runs each time the page opens.',
    notice: "Automations don't run here in the App Builder, so that nothing is created or deleted by mistake.",
    properties: [
      prop('flowName', 'Automation', 'flow', { required: true }),
      pick('flowLayout', 'Layout', 'oneColumn', [['oneColumn', 'One Column'], ['twoColumns', 'Two Columns']]),
      prop('flowArguments', 'Inputs', 'flowInputs', { default: [], dependsOn: 'flowName' }),
    ],
  }),
  component({
    name: 'flexipage:recentItems', label: 'Recent Items', icon: 'standard:record', pages: ANY, cost: 120, loadsData: true, description: 'Display the records someone opened last.',
    properties: [
      pick('labelType', 'Label', 'Recent Items', [['Custom', 'Custom'], ...RECENT_LABELS.map((l) => [l, l] as const)]),
      text('label', 'Custom Label', null, { required: true, shownWhen: { name: 'labelType', value: 'Custom' }, help: 'Your own heading.' }),
      prop('entityNames', 'Objects', 'objects', { default: ['Lead'], required: true }),
      count('pageSize', 'Number of Records to Display', 3, { max: 20 }),
    ],
  }),
  component({
    name: 'flexipage:launchpad', label: 'Launchpad', icon: 'standard:link', pages: ANY, cost: 40, description: 'Display quick links from any page.',
    notice: 'Create shortcuts to objects, pages, or external websites.',
    properties: [text('title', 'Title', null, { help: 'A heading above the shortcuts.' }), prop('items', 'Launchpad Items', 'launchItems', { default: [], max: 20 })],
  }),
  component({ name: 'home:recentRecordContainer', label: 'Recent Records', icon: 'standard:record', pages: HOME_AND_APP, cost: 120, loadsData: true, description: 'Display the records someone viewed last.',
    properties: [
      text('title', 'Title', 'Recent Records'), prop('entityNames', 'Objects', 'objects', { default: [], help: 'Leave it empty to show the records of every object.' }), count('rowsToDisplay', 'Number of Records to Display', 5, { max: 20 }),
      text('emptyText', 'Text when there are none', RECENT_NONE),
    ],
  }),
  component({ name: 'home:eventContainer', label: "Today's Events", icon: 'standard:event', pages: HOME, cost: 140, loadsData: true, description: "Display someone's next events of today.",
    properties: [
      text('title', 'Title', "Today's Events"), count('rowsToDisplay', 'Number of Events to Display', 5, { max: 20 }), tick('showNew', 'Show the New Event button', true),
      text('emptyText', 'Text when there are none', 'No more events today.'),
    ],
  }),
  component({ name: 'home:taskContainer', label: "Today's Tasks", icon: 'standard:task', pages: HOME, cost: 140, loadsData: true, acts: true, description: "Display someone's tasks that are due today, and on request the overdue or all open ones.",
    properties: [
      text('title', 'Title', "Today's Tasks"), count('rowsToDisplay', 'Number of Tasks to Display', 5, { max: 20 }),
      pick('startList', 'Opens on', 'today', [['today', 'Tasks due today'], ['overdue', 'Overdue tasks'], ['all', 'All open tasks']]),
      text('todayLabel', 'Name of the tasks due today', "Today's Tasks", { group: 'Names in the menu' }), text('overdueLabel', 'Name of the overdue tasks', 'Overdue', { group: 'Names in the menu' }), text('allLabel', 'Name of all open tasks', 'All Open', { group: 'Names in the menu' }),
      text('emptyText', 'Text when there are none', 'No tasks due today.'),
    ],
  }),
  component({ name: 'home:topDealsContainer', label: 'Key Deals - Recent Opportunities', icon: 'standard:opportunity', pages: HOME, cost: 140, loadsData: true, description: 'Display the opportunities someone viewed last.',
    properties: [text('title', 'Title', 'Key Deals - Recent Opportunities'), count('rowsToDisplay', 'Number of Records to Display', 5, { max: 20 }), text('emptyText', 'Text when there are none', RECENT_NONE)],
  }),
  component({
    name: 'forceActionLauncher:launcher', label: 'Action Launcher', icon: 'standard:action_list_component', pages: RECORD, maxPerPage: 1, acts: true, cost: 120,
    description: 'Guide users through multi-step actions.',
    notice: `Display a list of actions that guide your users through multi-step procedures. Each action opens in a window. ${ONCE}`,
    properties: [
      text('configurationName', 'Action Launcher Configuration', 'Action Launcher deployment', { required: true }),
      prop('deploymentName', 'Action Launcher Deployment', 'select', { choices: [] }),
      text('title', 'Action Launcher Title', 'Action Launcher', { help: 'A heading above the actions.' }),
      tick('showTopicsLabel', 'Show Topics Label', false, { help: 'Shows the group each action belongs to.' }),
    ],
  }),
  component({
    name: 'interaction_explorer:actionsAndRecommendations', label: 'Actions & Recommendations', icon: 'standard:action_list_component', pages: RECORD, maxPerPage: 1, acts: true, cost: 120,
    description: 'Guide users through multi-step actions using a list.',
    notice: `Display a list of actions. Guide your users through a multi-step procedure. Each action opens in a window. ${ONCE}`,
    properties: [text('title', 'Title', 'Actions & Recommendations'), prop('deploymentName', 'Actions & Recommendations Deployment', 'select', { choices: [] })],
  }),
];

/** Parts for working together: the feed, files, notes, topics. */
export const TEAM_COMPONENTS: readonly ComponentDef[] = [
  component({
    name: 'runtime_sales_activities:activityPanel', label: 'Activities', icon: 'standard:task2', pages: RECORD, cost: 360, loadsData: true, acts: true, maxPerPage: 1,
    description: 'Display the timeline of activities for the record.',
    notice: "The Activities component expands to accommodate a scrollable list. Place it at the bottom of the page so it doesn't hide other components.",
    properties: [
      tick('showLegacyActivityComposer', 'Use tabbed activity view', false),
      pick('timelineRange', 'The timeline starts with', 'months2', TIMELINE_RANGES, { help: 'Who saved a choice of their own under Timeline Settings keeps it.' }),
      pick('timelineOwner', 'Whose activities it starts with', 'all', [['all', 'All activities'], ['mine', 'My activities']]),
      pick('timelineOrder', 'Upcoming and overdue activities', 'oldest', [['oldest', 'Oldest dates first'], ['newest', 'Newest dates first']]),
      details('openTaskFields', 'Shown in an open task', TASK_DETAILS, ['WhoId', 'WhatId', 'Priority', 'Status', 'Description']),
      details('doneTaskFields', 'Shown in a completed task or call', TASK_DETAILS, ['WhoId', 'WhatId', 'Description']),
      details('eventFields', 'Shown in an event', EVENT_DETAILS, ['StartDateTime', 'EndDateTime', 'Location', 'Description']),
      tick('showEmail', 'Show Email', true), tick('showNewEvent', 'Show New Event', true), tick('showNewTask', 'Show New Task', true), tick('showLogACall', 'Show Log a Call', true),
    ],
  }),
  component({ name: 'forceChatter:recordFeedContainer', label: 'Feed', icon: 'standard:feed', pages: RECORD, cost: 260, loadsData: true, acts: true, description: 'Display the box for a new post and the posts about the record.' }),
  component({
    name: 'forceChatter:exposedFeed', label: 'Feed of Posts', icon: 'standard:feed', pages: ANY, cost: 220, loadsData: true, acts: true, description: 'Display a feed of posts.',
    properties: [pick('feedType', 'Feed Type', 'News', [['News', 'What I Follow'], ['Company', 'Company Highlights'], ['Record', 'This Record'], ['UserProfile', 'My Profile']])],
  }),
  component({ name: 'forceChatter:publisher', label: 'New Post', icon: 'standard:post', pages: ANY, cost: 60, acts: true, description: 'Display the box for a new post.' }),
  component({ name: 'forceContent:relatedFiles', label: 'Files', icon: 'standard:file', pages: RECORD, cost: 160, loadsData: true, acts: true, description: 'Display the files of the record, and add files.', properties: [count('rowsToDisplay', 'Number of Records to Display', 6, { max: 30 })] }),
  component({ name: 'force:notes', label: 'Notes', icon: 'standard:note', pages: RECORD, cost: 140, loadsData: true, acts: true, description: 'Display the notes of the record, and write new ones.', properties: [count('rowsToDisplay', 'Number of Records to Display', 6, { max: 30 })] }),
  component({
    name: 'forceChatter:topicsOnRecord', label: 'Topics', icon: 'standard:topic', pages: RECORD, cost: 80, loadsData: true, acts: true, description: 'Display the topics of the record, and add topics.',
    properties: [
      text('title', 'Title', 'Topics', { help: 'A heading above the topics.' }),
      text('placeholder', 'Placeholder Text', 'Add topics...', { help: 'The words in the box before someone types.' }),
      count('numTopics', 'Number of Topics Shown', 5, { start: '10', max: 25, help: 'The most topics to show.' }),
    ],
  }),
  component({
    name: 'forceChatter:trendingTopics', label: 'Trending Topics', icon: 'standard:topic', pages: ANY, cost: 60, loadsData: true, description: 'Display the topics people use most now.',
    properties: [text('title', 'Title', 'Trending Topics', { help: 'A heading above the topics.' }), count('numTopics', 'Number of Topics', 5, { max: 25 })],
  }),
  component({ name: 'runtime_sales_labels:myLabels', label: 'My Labels', icon: 'standard:topic2', pages: ANY, cost: 80, loadsData: true, acts: true, description: 'Display your labels, and add them to records.' }),
];
