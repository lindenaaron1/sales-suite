import states from '../../../sales/seed/globalValueSet/States.json' with { type: 'json' };
import leadHighlights from '../../../sales/seed/compactLayout/Lead.Highlights.json' with { type: 'json' };
import opportunityHighlights from '../../../sales/seed/compactLayout/Opportunity.Highlights.json' with { type: 'json' };
import opportunityLayout from '../../../sales/seed/layout/Opportunity.Opportunity_Layout.json' with { type: 'json' };
import taskLayout from '../../../sales/seed/layout/Task.Task_Layout.json' with { type: 'json' };
import hotLeads from '../../../sales/seed/listView/Lead.HotLeads.json' with { type: 'json' };
import closingThisMonth from '../../../sales/seed/listView/Opportunity.ClosingThisMonth.json' with { type: 'json' };
import contactButtons from '../../../sales/seed/listViewButtons/Contact.List_View.json' with { type: 'json' };
import leadButtons from '../../../sales/seed/listViewButtons/Lead.List_View.json' with { type: 'json' };
import leadPath from '../../../sales/seed/path/Lead.Lead_Path.json' with { type: 'json' };
import salesPath from '../../../sales/seed/path/Opportunity.Sales_Path.json' with { type: 'json' };
import logACall from '../../../sales/seed/quickAction/Task.LogACall.json' with { type: 'json' };
import newOpportunity from '../../../sales/seed/quickAction/Opportunity.NewOpportunity.json' with { type: 'json' };
import contactSearch from '../../../sales/seed/searchLayout/Contact.Search.json' with { type: 'json' };
import leadSearch from '../../../sales/seed/searchLayout/Lead.Search.json' with { type: 'json' };
import { OBJECT_ICONS, objectIcon } from '../icons.js';
import { formats, FILTER_OPERATORS, PATHS, RELATIVE_DATES, list, num, object, oneOf, seed, str, yes } from './schema.js';

export const FIELD_TYPES = [
  'Text', 'TextArea', 'LongTextArea', 'Html', 'Number', 'Currency', 'Percent', 'Checkbox', 'Date', 'DateTime', 'Time', 'Email', 'Phone', 'Url', 'Picklist', 'MultiselectPicklist', 'Lookup', 'AutoNumber', 'Summary', 'EncryptedText', 'Location',
] as const;

const picklistValue = object({ valueName: str('What is kept in the record.'), label: str('What the person sees.'), default: yes('The value a new record starts with.'), isActive: yes('False hides a value that old records still have.'),
  closed: yes('StageName of Opportunity and Status of Task: this step is the end.'), won: yes('StageName: the deal is won. Together with closed.'), probability: num('StageName: how likely, in percent.'),
  forecastCategory: oneOf(['Pipeline', 'Best Case', 'Commit', 'Omitted', 'Closed'], 'StageName.'), converted: yes('Status of Lead: the lead became a customer.'), responded: yes('Status of CampaignMember.'),
}, ['valueName', 'label']);
const layoutItem = object({ field: str('The API name of the field.'), behavior: oneOf(['Edit', 'Required', 'Readonly']) }, ['field', 'behavior']);

export const DATA = formats({
  object: {
    about: 'A thing the person keeps records of, such as a job or a property.',
    name: 'Ends in __c: Job__c. The ones that came with Sales have none: Contact.',
    notes: [
      'Make a new one with create_object, not with save_design: it also makes the layout, two list views, the record page, the tab and the report type.',
      'To change one, read it with get_design, change the body and save it with its version. To call it something else, change "label" and "pluralLabel" here, and the label of its tab (kind tab, same name). Its API name stays.',
      `Pictures for "icon": ${OBJECT_ICONS.map((word) => `${word} ${objectIcon(word)}`).join(', ')}.`,
      'compactLayoutAssignment is the second half of the name of a compactLayout: Highlights for Job__c.Highlights. It decides which fields stand at the top of the record page.',
    ],
    schema: object({
      label: str('One of them: Job.'), pluralLabel: str('Several of them: Jobs.'), description: str(), icon: str('standard:<name> or custom:custom1 to custom:custom113, see the notes.'),
      nameField: object({ type: oneOf(['Text', 'AutoNumber', 'PersonName']), label: str(), displayFormat: str('Of an AutoNumber: J-{0000}.'), startingNumber: num() }, ['type', 'label']),
      enableActivities: yes('Tasks, events and calls on its records.'), enableHistory: yes('Keeps who changed which value.'), enableSearch: yes(), enableReports: yes(),
      layoutAssignment: str('The second half of the name of its layout.'), compactLayoutAssignment: str(), keyPrefix: str('Never change it.'), sharingModel: str(), deploymentStatus: str(),
    }, ['label', 'pluralLabel', 'nameField']),
    examples: [
      { name: 'Property__c', label: 'Property', body: { label: 'Property', pluralLabel: 'Properties', description: 'A place we look after.', icon: 'custom:custom24', nameField: { type: 'Text', label: 'Property Name' }, enableActivities: true, enableHistory: true, enableSearch: true, enableReports: true, sharingModel: 'ReadWrite', deploymentStatus: 'Deployed' } },
      { name: 'Visit__c', label: 'Visit', body: { label: 'Visit', pluralLabel: 'Visits', description: 'One visit of a crew.', icon: 'custom:custom31', nameField: { type: 'AutoNumber', label: 'Visit Number', displayFormat: 'V-{0000}', startingNumber: 1 }, enableActivities: true, enableHistory: false, enableSearch: true, enableReports: true, sharingModel: 'ReadWrite', deploymentStatus: 'Deployed' } },
    ],
  },
  field: {
    about: 'One thing written down about a record.',
    name: '<object>.<field>, and the field ends in __c: Job__c.Price__c.',
    notes: [
      'Make a new one with create_field, not with save_design: it also puts the field on the page and makes the related list.',
      'To change one, such as adding a value to a picklist or making it required, read it with get_design, change the body and save it with its version.',
      'The steps of a deal are the values of Opportunity.StageName. Each needs its probability and forecastCategory, the last ones closed, and the good one won too.',
      'A formula field has "formula" and the type of its result in "type".',
      'In every formula ^ is worked out after * and /: 1000*(1+0.05)^2 is 1050^2. Write 1000*((1+0.05)^2).',
      'In a formula a percent field counts as 0.5 when it shows 50%, and a result of 0.6 in a Percent formula field shows 60%.',
    ],
    schema: object({
      label: str(), type: oneOf([...FIELD_TYPES, 'MasterDetail']), description: str(), inlineHelpText: str('Help beside the field.'), required: yes(), unique: yes(), externalId: yes(), defaultValue: str('A formula: TODAY(), "New" with quotes for text, true or false for a checkbox.'),
      length: num('Text 1 to 255, LongTextArea and Html 256 to 131072, EncryptedText 1 to 175.'), precision: num('All digits of a number, at most 18.'), scale: num('Digits after the point.'), visibleLines: num(),
      displayFormat: str('Of an AutoNumber.'), startingNumber: num(),
      valueSet: object({ restricted: yes('Only values of the list.'), valueSetName: str('A globalValueSet, in place of own values.'), valueSetDefinition: object({ sorted: yes('In alphabetical order.'), value: list(picklistValue) }, ['value']) }),
      referenceTo: { type: ['string', 'array'], items: { type: 'string' }, description: 'The object a Lookup leads to.' }, relationshipName: str('The plural name of the list on the other record, without spaces.'), deleteConstraint: oneOf(['SetNull', 'Restrict', 'Cascade'], 'What happens when the other record is deleted: emptied, refused, deleted too.'),
      formula: str(), formulaTreatBlanksAs: oneOf(['BlankAsZero', 'BlankAsBlank']),
      summaryForeignKey: str('<child object>.<its lookup to this object>'), summaryOperation: oneOf(['count', 'sum', 'min', 'max']), summarizedField: str('A field of the child object.'),
      summaryFilterItems: list(object({ field: str(), operation: oneOf(FILTER_OPERATORS), value: str() }, ['field', 'operation'])),
      trackHistory: yes(),
    }, ['type']),
    examples: [
      { name: 'Lead.Preferred_Season__c', label: 'Preferred Season', body: { label: 'Preferred Season', type: 'Picklist', inlineHelpText: 'When the work should be done.', valueSet: { restricted: true, valueSetDefinition: { sorted: false, value: [{ valueName: 'Spring', label: 'Spring', default: true }, { valueName: 'Summer', label: 'Summer' }, { valueName: 'Fall', label: 'Fall' }] } } } },
      { name: 'Opportunity.Expected_Value__c', label: 'Expected Value', body: { label: 'Expected Value', type: 'Currency', precision: 18, scale: 2, formula: 'Amount * Probability', formulaTreatBlanksAs: 'BlankAsZero' } },
    ],
  },
  validationRule: {
    about: 'Refuses to save a record while a formula is true, and says why.',
    name: '<object>.<rule>: Job__c.Price_Not_Below_Zero.',
    notes: [
      'The formula says when it is WRONG, not when it is right.', 'errorDisplayField shows the message at that field. Without it the message stands at the top.',
      'In every formula ^ is worked out after * and /: 1000*(1+0.05)^2 is 1050^2. Write 1000*((1+0.05)^2).',
      'In a formula a percent field counts as 0.5 when it shows 50%: Discount__c > 0.3 is true above 30%.',
      'A count or sum of child records is blank while the record is new. A rule such as Deals__c = 0 lets the new record in and holds from its next save on.'],
    schema: object({ active: yes(), description: str(), errorConditionFormula: str('True: the record is refused.'), errorMessage: str('Tells the person what to do, in plain words.'), errorDisplayField: str('The API name of a field.') }, ['active', 'errorConditionFormula', 'errorMessage']),
    examples: [
      { name: 'Opportunity.Amount_Not_Below_Zero', label: 'Amount not below zero', body: { active: true, errorConditionFormula: 'Amount < 0', errorMessage: 'The amount can\'t be below zero.', errorDisplayField: 'Amount' } },
      { name: 'Lead.Phone_Or_Email', label: 'Phone or e-mail', body: { active: true, description: 'A lead we can\'t reach is no use.', errorConditionFormula: 'AND(ISBLANK(Phone), ISBLANK(Email))', errorMessage: 'Enter a phone number or an e-mail address.' } },
    ],
  },
  layout: {
    about: 'Which fields the record page shows, in which order and sections, the buttons at the top and the lists of related records.',
    name: '<object>.<label>: Job__c.Job Layout. describe_object gives the one in use.',
    notes: [
      'Each section has one column (OneColumn) or two (TwoColumnsTopToBottom). The fields read from top to bottom in each column.',
      'To put a field first, move its item to the start of the first column of the first section. To put it into the strip at the very top of the page, use the compactLayout.',
      'A related list is named <child object>.<its lookup to this object>. RelatedActivityList, RelatedHistoryList, RelatedNoteList and RelatedFileList are always there to use.',
    ],
    schema: object({
      layoutSections: list(object({ label: str(), style: oneOf(['OneColumn', 'TwoColumnsTopToBottom', 'TwoColumnsLeftToRight']), customLabel: yes(), detailHeading: yes('Shows the heading on the page.'), editHeading: yes('Shows it while editing.'), layoutColumns: list(object({ layoutItems: list({ ...layoutItem, required: [] }) })) }, ['label', 'style', 'layoutColumns'])),
      relatedLists: list(object({ relatedList: str(), fields: list(str(PATHS)), sortField: str(), sortOrder: oneOf(['Asc', 'Desc']) }, ['relatedList'])),
      platformActionList: object({ actionListContext: str(), platformActionListItems: list(object({ actionName: str(), actionType: oneOf(['QuickAction', 'StandardButton', 'CustomButton']), sortOrder: num() }, ['actionName', 'actionType', 'sortOrder'])) }, [], 'The buttons at the top of the record. Left out: the usual ones.'),
      customButtons: list(str()), excludeButtons: list(str()),
    }, ['layoutSections']),
    examples: [seed(taskLayout), seed(opportunityLayout)],
  },
  compactLayout: {
    about: 'The strip of fields at the very top of a record page.',
    name: '<object>.<name>: Job__c.Highlights.',
    notes: ['The first field is the title, the others stand beside it. Six or seven are plenty.', 'It is used once the object names it: save the object with compactLayoutAssignment set to the second half of its name, here Highlights.'],
    schema: object({ label: str(), fields: list(str(PATHS), 'In the order they show.') }, ['label', 'fields']),
    examples: [seed(leadHighlights), seed(opportunityHighlights)],
  },
  searchLayout: {
    about: 'Where the search looks for records of an object, and what it shows.',
    name: '<object>.Search',
    notes: [],
    schema: object({ object: str(), searchFields: list(str()), searchResults: object({ fields: list(str(PATHS)) }, ['fields']), lookupDialog: object({ fields: list(str(PATHS)) }, ['fields']) }, ['object']),
    examples: [seed(leadSearch), seed(contactSearch)],
  },
  listView: {
    about: 'A list of records with its own columns, filters and order.',
    name: '<object>.<name>: Job__c.Open_Jobs. The list of everything is <object>.All.',
    notes: ['A new object has the list All with the name only. Give it the columns the person wants to see first: read it with get_design, change "columns" and save.'],
    schema: object({
      label: str(), columns: list(str(PATHS)), filterScope: oneOf(['Everything', 'Mine', 'RecentlyViewed']),
      filters: list(object({ field: str(PATHS), operation: oneOf(FILTER_OPERATORS), value: str(`For isNull True or False. A comma separates several values. ${RELATIVE_DATES}`) }, ['field', 'operation'])),
      booleanFilter: str('How the filters go together: 1 AND (2 OR 3). Left out: all of them.'), sortField: str(), sortOrder: oneOf(['Asc', 'Desc']),
    }, ['label', 'columns', 'filterScope']),
    examples: [seed(hotLeads), seed(closingThisMonth)],
  },
  listViewButtons: {
    about: 'The buttons above the lists of an object.',
    name: '<object>.List View',
    notes: ['customButtons holds the API names of designs of the kind button with displayType massActionButton.'],
    schema: object({ object: str(), standardButtons: list(str('New, Import, AddToCampaign, SendEmail, AddToActionableList, AssignLabel, IntelligenceView or PrintableView.')), customButtons: list(str()) }, ['object', 'standardButtons']),
    examples: [seed(leadButtons), seed(contactButtons)],
  },
  quickAction: {
    about: 'A button on a record that opens a small window: make a related record, change some fields, log a call, or start an automation with screens.',
    name: '<object>.<name>: Opportunity.NewOpportunity. The object is the one it makes or changes.',
    notes: ['It shows on a record once it stands in the layout, under platformActionList, with actionType QuickAction and the second half of its name.'],
    schema: object({
      label: str(), type: oneOf(['Create', 'Update', 'LogACall', 'SendEmail', 'Flow']), targetObject: str('What Create makes.'), targetParentField: str('The lookup of the new record that is filled with the record the button stands on.'), flowDefinition: str('For type Flow.'), description: str(), icon: str(), successMessage: str(),
      quickActionLayout: object({ layoutSectionStyle: oneOf(['OneColumn', 'TwoColumnsLeftToRight']), quickActionLayoutColumns: list(object({ quickActionLayoutItems: list(object({ field: str(), uiBehavior: oneOf(['Edit', 'Required', 'Readonly']) }, ['field', 'uiBehavior'])) }, ['quickActionLayoutItems'])) }, ['layoutSectionStyle', 'quickActionLayoutColumns']),
      fieldOverrides: list(object({ field: str(), literalValue: { description: 'A fixed value.' }, formula: str() }, ['field']), 'What is filled in at the start.'),
    }, ['label', 'type']),
    examples: [seed(logACall), seed(newOpportunity)],
  },
  button: {
    about: 'A button or link that opens an address.',
    name: '<object>.<name>: Account.Open_Map.',
    notes: ['It shows once it stands in the layout: on a record under customButtons or platformActionList (actionType CustomButton), above a list under listViewButtons.', 'It can\'t start a call or an e-mail. Click the number or the address on the record for that.'],
    schema: object({ masterLabel: str(), displayType: oneOf(['button', 'link', 'massActionButton']), linkType: oneOf(['url']), openType: oneOf(['newWindow', 'replace']), url: str('https://... or /... for a page of Sales Suite. {!Account.Name} puts in a value of the record.'), requireRowSelection: yes(), description: str() }, ['masterLabel', 'displayType', 'openType', 'url']),
    examples: [
      { name: 'Account.Open_Map', label: 'Open Map', body: { masterLabel: 'Open Map', displayType: 'button', linkType: 'url', openType: 'newWindow', url: 'https://www.openstreetmap.org/search?query={!URLENCODE(Account.BillingCity)}' } },
      { name: 'Lead.Search_The_Web', label: 'Search the Web', body: { masterLabel: 'Search the Web', displayType: 'link', linkType: 'url', openType: 'newWindow', url: 'https://www.example.com/search?q={!URLENCODE(Lead.Company)}' } },
    ],
  },
  path: {
    about: 'The arrows at the top of a record page that show how far a record has come, with what matters at each step.',
    name: '<object>.<name>: Job__c.Job_Path.',
    notes: ['It follows a picklist field of the object, one step for each value.', 'The page shows it once it has the component runtime_sales_pathassistant:pathAssistant.'],
    schema: object({
      masterLabel: str(), active: yes(), object: str(), picklistField: str(), recordTypeName: str('Always __MASTER__.'), celebrations: yes('Celebrates the last step.'),
      pathAssistantSteps: list(object({ picklistValueName: str(), label: str(), fieldNames: list(str(), 'The fields that matter at this step.'), info: str('Advice for this step.') }, ['picklistValueName', 'fieldNames'])),
    }, ['masterLabel', 'active', 'object', 'picklistField', 'recordTypeName', 'pathAssistantSteps']),
    examples: [seed(leadPath), seed(salesPath)],
  },
  globalValueSet: {
    about: 'A list of values that several picklist fields share.',
    name: 'Letters, numbers and single underscores: Crews.',
    notes: ['A field uses it with valueSet: {"valueSetName": "Crews"}.'],
    schema: object({ masterLabel: str(), description: str(), sorted: yes(), customValue: list(object({ fullName: str('What is kept in the record.'), label: str(), default: yes(), isActive: yes(), country: str('Of a state: the country it belongs to.') }, ['fullName', 'label'])) }, ['masterLabel', 'customValue']),
    examples: [
      { name: 'Crews', label: 'Crews', body: { masterLabel: 'Crews', sorted: false, customValue: [{ fullName: 'Crew A', label: 'Crew A' }, { fullName: 'Crew B', label: 'Crew B' }, { fullName: 'Weekend', label: 'Weekend Crew' }] } },
      { ...seed(states), body: { ...seed(states).body, customValue: states.body.customValue.slice(0, 3) } },
    ],
  },
});
