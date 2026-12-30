import type { ComponentDef } from '../types.js';
import { HOME_AND_APP, RECORD, component, count, pick, prop, text, tick } from './props.js';

const OPPORTUNITY = ['Opportunity'];

const custom = (plan: Omit<Parameters<typeof component>[0], 'group'>): ComponentDef => component({ ...plan, group: 'Custom' });

/** Parts made for the Sales app. They keep their look until someone changes a setting. */
export const SALES_COMPONENTS: readonly ComponentDef[] = [
  custom({
    name: 'c:actionButton', label: 'Action Button', icon: 'standard:action_list_component', pages: RECORD, acts: true, cost: 10,
    description: 'One large button for any action of the object, such as New Task, New Event or an automation.',
    properties: [
      prop('actionName', 'Action', 'action', { required: true }),
      text('label', 'Button text', null, { help: "Leave it empty to show the action's own label." }),
      pick('look', 'Look', 'neutral', [['brand', 'Blue'], ['neutral', 'White'], ['destructive', 'Red']]),
    ],
  }),
  custom({
    name: 'c:oppNotes', label: 'Opportunity Notes Box', icon: 'standard:note', pages: RECORD, objects: OPPORTUNITY, acts: true,
    description: "A large box for the notes of the opportunity. It saves when you click away.",
    properties: [
      prop('fieldName', 'Field', 'field', { default: 'Description', required: true }),
      text('label', 'Label', 'Notes'),
      text('placeholder', 'Words in the empty box', 'Notes about this opportunity'),
    ],
  }),
  custom({
    name: 'c:oppPath', label: 'Opportunity Stage Arrows', icon: 'standard:sales_path', pages: RECORD, objects: OPPORTUNITY, acts: true, cost: 60,
    description: 'The stages as arrows. Click a stage to move the opportunity there.',
    properties: [text('closeText', 'Text before the closing stages', 'Close this opportunity as:')],
  }),
  custom({
    name: 'c:oppTaskList', label: 'Opportunity Task List', icon: 'standard:task', pages: HOME_AND_APP, acts: true, loadsData: true, cost: 220,
    description: 'Your open opportunity tasks: past due first, in red, then today. Click a row to open the opportunity.',
    properties: [
      text('title', 'Title', 'Opportunity tasks'),
      count('daysAhead', 'Days ahead to show', 0, { min: 0, max: 365, help: '0 shows the tasks that are due today or past due.' }),
      count('rows', 'Tasks to show at most', 2000, { max: 2000 }),
      tick('showOpportunity', 'Show the name of the opportunity', true),
      text('noneText', 'Text when there are none', 'No opportunity tasks are due today or past due.', { help: 'Change it too when the list shows tasks of the days ahead.' }),
      tick('showUpcoming', 'Show how many are coming up', false),
    ],
  }),
];

/** Own parts of a screen of an automation, not of a page. The automation builder lists them; none ship. */
export const SCREEN_COMPONENTS: readonly { readonly name: string; readonly label: string; readonly description: string; readonly inputs: readonly { readonly name: string; readonly label: string }[] }[] = [];
