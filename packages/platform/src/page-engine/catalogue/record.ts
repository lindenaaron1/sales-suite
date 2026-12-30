import type { ComponentDef } from '../types.js';
import { ACTION_NAMES, RECORD, component, count, pick, prop, text, tick } from './props.js';

const HIDE_FOLLOW = 'Hides the Follow button for users in the desktop app.';
const VISIBLE_ACTIONS = 'How many actions show as buttons. The rest go into the drop-down menu.';

const RELATED_LIST_TYPE = [['NONE', 'Default'], ['BASIC', 'Basic List'], ['ADVGRID', 'Enhanced List'], ['TILE', 'Tiles']] as const;
const LAYOUT_LISTS: ComponentDef['contentFrom'] = { text: 'Related Lists content comes from page layouts.', links: ['layoutLists'] };

/** The parts of a record page. */
export const RECORD_COMPONENTS: readonly ComponentDef[] = [
  component({
    name: 'force:highlightsPanel', label: 'Highlights Panel', icon: 'standard:record', pages: RECORD, cost: 260, acts: true,
    description: 'Display page-level actions and the key fields of a record.',
    contentFrom: {
      text: 'Highlights Panel content comes from compact layouts and page layouts. With dynamic actions enabled, actions come from the App Builder.',
      links: ['compactLayout', 'pageLayout'],
    },
    properties: [
      tick('collapsed', 'Show as collapsed (desktop only)', false, { help: 'Shows only the name of the record and its actions until someone opens the panel.' }),
      tick('hideChatterActions', 'Hide Follow/Unfollow button (desktop only)', false, { help: HIDE_FOLLOW }),
      count('numVisibleActions', 'Visible Action Buttons (desktop only)', 3, { min: 0, max: 10, help: VISIBLE_ACTIONS }),
      tick('enableActionsConfiguration', 'Dynamic Actions', false, { help: 'Choose the actions here instead of taking them from the page layout.' }),
      { ...ACTION_NAMES, shownWhen: { name: 'enableActionsConfiguration', value: 'true' } },
      prop('enableActionsInNative', 'Dynamic Actions on phones', 'hidden', { default: 'false' }),
    ],
  }),
  component({
    name: 'record_flexipage:dynamicHighlights', label: 'Dynamic Highlights Panel', group: 'Fields', icon: 'standard:record', pages: RECORD, cost: 240, acts: true, maxPerPage: 1,
    description: 'Display page-level actions and up to 12 fields that you choose.',
    properties: [
      prop('primaryField', 'Primary Field', 'fields', { max: 1 }),
      prop('secondaryFields', 'Fields', 'fields', { max: 12 }),
      count('numVisibleActions', 'Visible Action Buttons (desktop only)', 3, { min: 0, max: 10, help: VISIBLE_ACTIONS }),
      tick('hideChatterActions', 'Hide Follow/Unfollow button (desktop only)', true, { help: HIDE_FOLLOW }),
      ACTION_NAMES,
    ],
  }),
  component({
    name: 'force:detailPanel', label: 'Record Detail', icon: 'standard:record', pages: RECORD, cost: 420,
    description: 'Display the fields of the record, from its page layout.',
    notice: 'This shows the fields of the page layout. Switch to fields on the page to choose here which fields and sections appear, and when.',
    contentFrom: { text: 'Record Detail content comes from page layouts.', links: ['layoutFields'] },
  }),
  component({
    name: 'flexipage:fieldSection', label: 'Field Section', group: 'Fields', icon: 'standard:record_update', pages: RECORD, cost: 60,
    description: 'Display fields in a section that people can collapse.',
    properties: [
      prop('label', 'Label', 'label', { default: 'Information' }),
      prop('columns', 'Columns', 'parts', { max: 2 }),
      pick('tabOrder', 'Tab order', 'leftRight', [['leftRight', 'Left-Right'], ['topDown', 'Top-Down']]),
      tick('showHeader', 'Show header', true),
      tick('collapsedByDefault', 'Collapse section by default', false, { shownWhen: { name: 'showHeader', value: 'true' } }),
    ],
  }),
  component({ name: 'flexipage:column', label: 'Column', icon: 'standard:record', pages: RECORD, inPalette: false, cost: 0, description: 'One column of a Field Section.', properties: [prop('body', 'Fields', 'fields')] }),
  component({ name: 'flexipage:blankSpace', label: 'Blank Space', group: 'Fields', icon: 'standard:empty', pages: RECORD, cost: 0, description: 'Leave a space between the fields of a Field Section.' }),
  component({
    name: 'runtime_sales_pathassistant:pathAssistant', label: 'Path', icon: 'standard:sales_path', pages: RECORD, cost: 160, acts: true,
    description: "Display a record's progress through a process, with key fields and guidance for each step.",
    contentFrom: { text: 'Path content is configured in Setup.', links: ['path'] },
    properties: [
      pick('variant', 'Format', 'linear', [['linear', 'Linear'], ['non-linear', 'Non-linear']], { help: 'Linear shows every step before the current one as complete. Non-linear shows only the current step.' }),
      tick('hideUpdateButton', 'Hide path update button', false, { help: 'Hides the button that marks a step as complete.' }),
    ],
  }),
  component({
    name: 'force:relatedListContainer', label: 'Related Lists', icon: 'standard:related_list', pages: RECORD, cost: 380, loadsData: true,
    description: 'Display all related lists of the record, from its page layout.',
    contentFrom: LAYOUT_LISTS,
    properties: [
      pick('relatedListComponentOverride', 'Related List Type', 'NONE', RELATED_LIST_TYPE.slice(0, 3), { help: 'Default shows a basic list for some related lists and tiles for the others.' }),
      prop('rowsToDisplay', 'Number of Records to Display', 'hidden', { default: '10' }),
      prop('showActionBar', 'Show list view action bar', 'hidden', { default: 'true' }),
    ],
  }),
  component({
    name: 'force:relatedListSingleContainer', label: 'Related List - Single', icon: 'standard:related_list', pages: RECORD, cost: 140, loadsData: true,
    description: 'Display one related list of the record.',
    contentFrom: LAYOUT_LISTS,
    properties: [
      prop('parentFieldApiName', 'Parent Record', 'parentRecord', { default: 'Record.Id', required: true }),
      prop('relatedListApiName', 'Related List', 'relatedList', { required: true, dependsOn: 'parentFieldApiName' }),
      pick('relatedListComponentOverride', 'Related List Type', 'NONE', RELATED_LIST_TYPE),
      count('rowsToDisplay', 'Number of Records to Display', 10, { max: 30 }),
      tick('showActionBar', 'Show list view action bar', true),
    ],
  }),
  component({
    name: 'lst:dynamicRelatedList', label: 'Dynamic Related List - Single', icon: 'standard:related_list', pages: RECORD, cost: 150, loadsData: true,
    description: 'Display one related list of the record, with the fields, filters and actions you choose.',
    properties: [
      prop('parentFieldApiName', 'Parent Record', 'parentRecord', { default: 'Record.Id', required: true }),
      prop('relatedListApiName', 'Related List', 'relatedList', { required: true, dependsOn: 'parentFieldApiName' }),
      text('relatedListLabel', 'Related List Label', null, { required: true }),
      pick('relatedListDisplayType', 'Related List Type', 'NONE', [['LIST', 'List'], ['TILE', 'Tile'], ['ADVGRID', 'Enhanced List'], ['NONE', 'Default']], { required: true }),
      count('maxRecordsToDisplay', 'Number of Records to Display', 10, { required: true, max: 30 }),
      tick('showActionBar', 'Show list view action bar', true),
      prop('relatedListFieldAliases', 'Related List Fields', 'relatedFields', { default: [], max: 10, dependsOn: 'relatedListApiName' }),
      prop('sortFieldAlias', 'Sort Field', 'relatedField', { required: true, dependsOn: 'relatedListApiName', default: '__DEFAULT__' }),
      pick('sortFieldOrder', 'Sort Order', 'Default', [['Default', 'Default'], ['Ascending', 'Ascending'], ['Descending', 'Descending']], { required: true }),
      prop('adminFilters', 'Related List Filters', 'relatedFilters', { default: [], dependsOn: 'relatedListApiName' }),
      { ...ACTION_NAMES, dependsOn: 'relatedListApiName' },
    ],
  }),
  component({
    name: 'force:relatedListQuickLinksContainer', label: 'Related List Quick Links', icon: 'standard:related_list', pages: RECORD, cost: 180, loadsData: true,
    description: 'Display links to the related lists of the record, with the number of records in each.',
    contentFrom: LAYOUT_LISTS,
    properties: [tick('hideHeader', 'Hide Header', false)],
  }),
  component({
    name: 'console:relatedRecord', label: 'Related Record', icon: 'standard:related_list', pages: RECORD, cost: 180, loadsData: true, acts: true,
    description: 'Let users view a related record, edit it inline, change the linked record, and create a new related record.',
    contentFrom: { text: 'Choose an object that has a quick action to update the record. The fields come from the layout of the quick action.', links: ['quickAction'] },
    properties: [
      text('titleFieldName', 'Header Label', null, { help: "Leave it empty to show the related record's name." }),
      prop('lookupFieldName', 'Lookup Field', 'parentRecord', { required: true, start: 'Record.Id' }),
      prop('updateQuickActionName', 'Update Action', 'updateAction', { required: true, dependsOn: 'lookupFieldName', help: 'The fields of this action are the fields people see and can edit.' }),
      prop('createQuickActionName', 'Create Action', 'createAction', { dependsOn: 'lookupFieldName', help: 'The window that opens to make a new related record.' }),
    ],
  }),
  component({
    name: 'runtime_sales_merge:mergeCandidatesPreviewCard', label: 'Potential Duplicates', icon: 'standard:merge', pages: RECORD, cost: 160, loadsData: true,
    description: "On a record's home page, display the number of duplicate records.",
    notice: "On a record's home page, display the number of duplicate records.",
    properties: [pick('displayOption', 'Display Options', 'Card', [['Toast', 'Toast notification'], ['Card', 'Card'], ['Both', 'Both']], { start: 'Both', help: 'How people learn that there are possible duplicates.' })],
  }),
  component({ name: 'force:entityHistory', label: 'History', icon: 'standard:recent', pages: RECORD, cost: 120, loadsData: true, description: 'Display who changed which field of the record, and when.' }),
  component({ name: 'force:privacyConsentStatus', label: 'Privacy Consent Status', icon: 'standard:individual', pages: RECORD, description: 'Display what the person agreed to receive.' }),
];
