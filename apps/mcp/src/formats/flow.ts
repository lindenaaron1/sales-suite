import wonFollowUp from '../../../sales/seed/flow/Won_Opportunity_Follow_Up.json' with { type: 'json' };
import type { JsonObject } from '../program.js';
import { formats, list, num, object, oneOf, seed, str, yes } from './schema.js';

const OPERATORS = ['EqualTo', 'NotEqualTo', 'GreaterThan', 'LessThan', 'GreaterThanOrEqualTo', 'LessThanOrEqualTo', 'StartsWith', 'EndsWith', 'Contains', 'IsNull', 'IsBlank', 'IsChanged', 'In', 'NotIn'];
const DATA_TYPES = ['String', 'Number', 'Currency', 'Boolean', 'Date', 'DateTime', 'SObject'];

const value = object({
  stringValue: str('Text, and a value of a picklist.'), numberValue: { type: 'number' }, booleanValue: yes(), dateValue: str('2027-01-31'), dateTimeValue: str(),
  elementReference: str('A name, without {! }: $Record.OwnerId, a formula, a variable, or <Get Records element>.Name.'),
}, [], 'Exactly one of these.');
const connector = object({ targetReference: str('The name of the next step.') }, ['targetReference']);
const filters = list(object({ field: str(), operator: oneOf(OPERATORS), value }, ['field', 'operator']));
const logic = str('and, or, or 1 AND (2 OR 3).');
const conditions = list(object({ leftValueReference: str('$Record.Status__c'), operator: oneOf(OPERATORS), rightValue: value }, ['leftValueReference', 'operator']));
const fields = list(object({ field: str(), value }, ['field', 'value']));
const step = (more: { readonly [name: string]: JsonObject }, needed: readonly string[] = [], about?: string): JsonObject =>
  list(object({ name: str('Letters, numbers and single underscores. Used once in the automation.'), label: str('What the person reads on the canvas.'), locationX: num(), locationY: num(), connector, ...more }, ['name', 'label', ...needed]), about);

export const FLOWS = formats({
  flow: {
    about: 'An automation: something that happens by itself when a record is made or changed, some days later, or on a schedule. Or a small window with questions that a button opens.',
    name: 'Letters, numbers and single underscores: Estimate_Reminder.',
    notes: [
      'Saving keeps it, also with mistakes. It runs only after activate_design, and each later change has to be activated again.',
      'processType is AutoLaunchedFlow. Only one with screens is Flow.',
      'start.triggerType: RecordAfterSave can make and change other records. RecordBeforeSave is for filling fields of the record itself: use assignments to $Record.<field>, nothing else.',
      'With doesRequireRecordChangedToMeetCriteria true it runs when the record comes to meet the filters, not at every later save.',
      '"Remind me three days after": start.scheduledPaths, with offsetNumber 3, offsetUnit Days and timeSource RecordTriggerEvent (after the save) or RecordField with recordField (around a date of the record; a negative number is before it). A path then checks by a decision whether the reminder is still needed. The second example shows it.',
      'Every night or every week: start {"triggerType": "Scheduled", "object": "Job__c", "filters": [...], "schedule": {"frequency": "Weekly", "startDate": "2027-01-04", "startTime": "08:00:00.000Z"}}. It runs once for each record that meets the filters. When it makes, changes or deletes anything, the person switches it on, not you.',
      'A task has WhoId for a lead or contact, and WhatId for any other record.',
      'In every formula ^ is worked out after * and /: 1000*(1+0.05)^2 is 1050^2. Write 1000*((1+0.05)^2).',
      'In a formula a percent field counts as 0.5 when it shows 50%. To put a result into a percent field, multiply it by 100: ({!$Record.Probability} + 0.1) * 100 turns 50% into 60%. Without a formula, for example in an assignment, 50% is the number 50.',
      'start.filters compare text as a search does: "chicago" also finds "Chicago", and an empty text finds a blank field. A decision compares letter by letter.',
      'A path around a date is left out when that date is in the past and the path\'s own time was over more than a day ago. The list of failed runs says so.',
      'This program sends no e-mail. An e-mail step only writes down what would be sent. Use a task or a notification as the reminder.',
      'The steps that can be called from actionCalls are under "actions".',
    ],
    schema: object({
      label: str(), interviewLabel: str('Leave it out.'), description: str('One plain sentence on what it does.'), processType: oneOf(['AutoLaunchedFlow', 'Flow']), status: oneOf(['Active', 'Draft']),
      start: object({
        object: str('The object that starts it.'), triggerType: oneOf(['RecordAfterSave', 'RecordBeforeSave', 'RecordBeforeDelete', 'Scheduled']), recordTriggerType: oneOf(['Create', 'Update', 'CreateAndUpdate', 'Delete']),
        doesRequireRecordChangedToMeetCriteria: yes(), filterLogic: logic, filters, filterFormula: str('A formula in place of the filters.'), connector,
        scheduledPaths: list(object({ name: str(), label: str(), offsetNumber: num(), offsetUnit: oneOf(['Minutes', 'Hours', 'Days', 'Months']), timeSource: oneOf(['RecordTriggerEvent', 'RecordField']), recordField: str(), connector }, ['name', 'label', 'offsetNumber', 'offsetUnit', 'timeSource', 'connector'])),
        schedule: object({ frequency: oneOf(['Once', 'Daily', 'Weekdays', 'Weekly']), startDate: str(), startTime: str() }, ['frequency', 'startDate', 'startTime']), locationX: num(), locationY: num(),
      }),
      formulas: list(object({ name: str(), dataType: oneOf(DATA_TYPES), expression: str('TODAY() + 7. Fields of the record as {!$Record.Name}.'), scale: num() }, ['name', 'dataType', 'expression'])),
      variables: list(object({ name: str(), dataType: oneOf(DATA_TYPES), objectType: str(), isCollection: yes(), isInput: yes(), isOutput: yes(), value }, ['name', 'dataType'])),
      textTemplates: list(object({ name: str(), text: str(), isViewedAsPlainText: yes() }, ['name', 'text'])),
      decisions: step({ defaultConnector: connector, defaultConnectorLabel: str(), rules: list(object({ name: str(), label: str(), conditionLogic: logic, conditions, connector }, ['name', 'label', 'conditions'])) }, ['rules'], 'Goes one way or another.'),
      assignments: step({ assignmentItems: list(object({ assignToReference: str(), operator: oneOf(['Assign', 'Add', 'Subtract', 'AddItem']), value }, ['assignToReference', 'operator', 'value'])) }, ['assignmentItems']),
      recordCreates: step({ object: str(), inputAssignments: fields }, ['object', 'inputAssignments'], 'Makes a record.'),
      recordUpdates: step({ object: str(), filterLogic: logic, filters, inputAssignments: fields, inputReference: str('$Record, to change the record itself.') }, ['inputAssignments'], 'Changes records.'),
      recordLookups: step({ object: str(), filterLogic: logic, filters, sortField: str(), sortOrder: oneOf(['Asc', 'Desc']), getFirstRecordOnly: yes(), storeOutputAutomatically: yes('Set it to true.') }, ['object'], 'Finds records.'),
      loops: step({ collectionReference: str(), iterationOrder: oneOf(['Asc', 'Desc']), nextValueConnector: connector, noMoreValuesConnector: connector }, ['collectionReference']),
      actionCalls: step({ actionName: str(), actionType: str(), inputParameters: list(object({ name: str(), value }, ['name', 'value'])) }, ['actionName', 'actionType'], 'One of "actions".'),
      customErrors: step({ customErrorMessages: list(object({ errorMessage: str(), isFieldError: yes(), fieldSelection: str() }, ['errorMessage'])) }, ['customErrorMessages'], 'Refuses the save.'),
      screens: step({ allowBack: yes(), allowFinish: yes(), fields: list(object({ name: str(), fieldType: oneOf(['InputField', 'LargeTextArea', 'DisplayText', 'DropdownBox', 'RadioButtons', 'MultiSelectCheckboxes']), fieldText: str(), dataType: str(), isRequired: yes(), choiceReferences: list(str()) }, ['name', 'fieldType'])) }, ['fields'], 'Only with processType Flow.'),
      choices: list(object({ name: str(), choiceText: str(), dataType: str(), value }, ['name', 'choiceText', 'dataType'])),
    }, ['label', 'processType', 'start']),
    examples: [
      seed(wonFollowUp),
      {
        name: 'New_Lead_Reminder', label: 'Remind me of a new lead after three days',
        body: {
          label: 'Remind me of a new lead after three days', description: 'Three days after a lead was made, this makes a task when nobody has contacted the lead yet.', processType: 'AutoLaunchedFlow', status: 'Active',
          start: {
            object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create',
            scheduledPaths: [{ name: 'After_three_days', label: 'Three days after', offsetNumber: 3, offsetUnit: 'Days', timeSource: 'RecordTriggerEvent', connector: { targetReference: 'Still_new' } }],
          },
          formulas: [{ name: 'TheDay', dataType: 'Date', expression: 'TODAY()' }, { name: 'TaskSubject', dataType: 'String', expression: 'LEFT("Call " & {!$Record.Name}, 255)' }],
          decisions: [{
            name: 'Still_new', label: 'Is the lead still new?', defaultConnectorLabel: 'No',
            rules: [{ name: 'Yes_still_new', label: 'Yes', conditionLogic: 'and', conditions: [{ leftValueReference: '$Record.Status', operator: 'EqualTo', rightValue: { stringValue: 'New' } }], connector: { targetReference: 'Make_the_task' } }],
          }],
          recordCreates: [{
            name: 'Make_the_task', label: 'Make the task', object: 'Task',
            inputAssignments: [
              { field: 'Subject', value: { elementReference: 'TaskSubject' } }, { field: 'ActivityDate', value: { elementReference: 'TheDay' } }, { field: 'OwnerId', value: { elementReference: '$Record.OwnerId' } },
              { field: 'WhoId', value: { elementReference: '$Record.Id' } }, { field: 'Status', value: { stringValue: 'Not Started' } }, { field: 'Priority', value: { stringValue: 'High' } },
            ],
          }],
        },
      },
    ],
  },
});
