import sales from '../../../sales/seed/app/Sales.json' with { type: 'json' };
import contactPage from '../../../sales/seed/pageAssignment/Sales.Contact.json' with { type: 'json' };
import leadPage from '../../../sales/seed/pageAssignment/Sales.Lead.json' with { type: 'json' };
import leadDuplicates from '../../../sales/seed/setting/Duplicate_Rules_Lead.json' with { type: 'json' };
import leadLists from '../../../sales/seed/setting/List_Settings_Lead.json' with { type: 'json' };
import feedTab from '../../../sales/seed/tab/Feed.json' with { type: 'json' };
import texts from '../../../sales/seed/text/Program.json' with { type: 'json' };
import { APP_ICONS, appIcon } from '../icons.js';
import { formats, list, num, object, oneOf, seed, str, yes } from './schema.js';

export const TABS = ['standard-home', 'standard-Lead', 'standard-Contact', 'standard-Account', 'standard-Opportunity', 'standard-Task', 'standard-Event', 'standard-Note', 'standard-Campaign', 'standard-report', 'standard-Dashboard'] as const;

export const APPS = formats({
  app: {
    about: 'A set of tabs with a name, a picture and a color. It has its own place in the strip at the left.',
    name: 'Letters, numbers and single underscores: Estimates.',
    notes: [
      'Make a new one with create_app. To add a tab, take one away or change their order: read it with get_design, change "tabs" and save.',
      `Tabs are names of tabs. An object you made has one with its own name: Job__c. Of the program: ${TABS.join(', ')}.`,
      `Pictures for "icon": ${APP_ICONS.map((word) => `${word} ${appIcon(word)}`).join(', ')}.`,
      'Keep every part of the body that you don\'t change.',
    ],
    schema: object({
      label: str(), description: str(), tabs: list(str(), 'From left to right. The first one opens with the app.'), icon: str('utility:<name>. Without one the first letters of the name show.'), color: str('#0B827C'), emptyHome: yes('The page behind standard-home is blank until one is made for this app.'),
      formFactors: list(str()), navType: oneOf(['Standard']), uiType: oneOf(['Lightning']), utilityBar: str(),
    }, ['label', 'tabs', 'formFactors', 'navType', 'uiType']),
    examples: [seed(sales), { name: 'Front_Desk', label: 'Front Desk', body: { label: 'Front Desk', description: 'Calls, visitors and appointments.', tabs: ['standard-Contact', 'standard-Task', 'standard-Event'], icon: 'utility:call', color: '#7526E3', emptyHome: true, formFactors: ['Large'], navType: 'Standard', uiType: 'Lightning' } }],
  },
  tab: {
    about: 'What an app can show in its bar: an object, a page of its own, or an address.',
    name: 'An object\'s tab has the name of the object: Job__c. Others: letters, numbers and single underscores.',
    notes: ['A new object brings its tab along. Make one for an AppPage or a web address.', 'It shows once an app has its name in "tabs".'],
    schema: object({ label: str(), icon: str('standard:<name> or custom:custom1 to custom:custom113.'), object: str(), customObject: yes('Of an object you made.'), page: str('The API name of an AppPage.'), url: str('https://...'), description: str() }, ['label', 'icon']),
    examples: [seed(feedTab), { name: 'Weather', label: 'Weather', body: { label: 'Weather', url: 'https://www.weather.gov', icon: 'custom:custom3' } }],
  },
  pageAssignment: {
    about: 'Which record page or first page an app uses.',
    name: '<app>.<object>, or <app>.standard-home.',
    notes: ['activate_design makes it: give it the page and the app. It is rarely saved by hand.'],
    schema: object({ app: str(), pageOrSobjectType: str('The object, or standard-home.'), actionName: oneOf(['View', 'Tab'], 'Tab for a first page.'), formFactor: oneOf(['Large']), page: str() }, ['pageOrSobjectType', 'actionName', 'formFactor', 'page']),
    examples: [seed(leadPage), seed(contactPage)],
  },
  text: {
    about: 'A word or sentence of the program itself, such as the name of a button.',
    name: 'list_designs shows them. A new name does nothing: change one that is there.',
    notes: ['This changes the words in every app.'],
    schema: object({ value: str('The words that show.'), description: str('Where they show.'), category: str() }, ['value']),
    examples: [seed(texts[0]!), seed(texts[1]!)],
  },
  setting: {
    about: 'A setting of an object: when a new record looks like one that is there already, how its lists start out, or what happens when a lead is converted.',
    name: 'Duplicate_Rules_<object>, List_Settings_<object> or Lead_Conversion. list_designs shows them.',
    notes: ['An object you made has none until you save one. List_Settings_Job__c with display "kanban" shows its list as a board with one column for each step.', 'A setting of the object works in every app.'],
    schema: object({
      object: str(), description: str(),
      rules: list(object({ fields: list(str()) }, ['fields']), 'Duplicate_Rules: the records match when all these fields are the same.'), columns: list(str(), 'Duplicate_Rules: what the warning shows of the other record.'),
      display: oneOf(['table', 'kanban', 'split'], 'List_Settings: how the lists start out.'), kanban: object({ groupBy: str('A picklist field: one column for each value.'), summarizeBy: { type: ['string', 'null'], description: 'A number that each column adds up.' } }),
      charts: list(object({ name: str(), type: oneOf(['column', 'bar', 'donut']), aggregate: str('Count, Sum, Average.'), field: str('What is added up.'), groupBy: str() })), pickColumns: list(str(), 'What shows when a lookup is filled in.'),
      intelligence: object({ columns: list(str()), editable: list(str()), filterFields: list(str()), idleDays: num() }, [], 'What the Intelligence View shows.'),
      mapping: list(object({ field: str('Of the lead.'), mapsTo: str('Account.Name') }, ['field', 'mapsTo']), 'Lead_Conversion.'), stage: str('Lead_Conversion: the first step of the new deal.'), closeInDays: num(), shown: list(str()), matches: list(str()),
    }, ['object']),
    examples: [seed(leadDuplicates), seed(leadLists)],
  },
  emailTemplate: {
    about: 'A text to start an e-mail with.',
    name: 'Letters, numbers and single underscores: Estimate_Sent.',
    notes: ['{{{Recipient.FirstName}}} puts in a field of the person it goes to, {{{Sender.Name}}} the person who writes.', 'This program sends no e-mail itself: it keeps what was written, and the person copies it into their own mail.'],
    schema: object({ subject: str(), html: str('Simple HTML: p, b, i, ul, li, a, br.'), folder: str() }, ['subject', 'html']),
    examples: [
      { name: 'Estimate_Sent', label: 'Estimate sent', body: { subject: 'Your estimate', html: '<p>Hello {{{Recipient.FirstName}}},</p><p>Thank you for having us. Your estimate is attached. Do you have any questions?</p><p>{{{Sender.Name}}}</p>' } },
      { name: 'Thank_You', label: 'Thank you', body: { subject: 'Thank you', html: '<p>Hello {{{Recipient.FirstName}}},</p><p>It was a pleasure to work for you. We are happy to hear how you like it.</p><p>{{{Sender.Name}}}</p>' } },
    ],
  },
});
