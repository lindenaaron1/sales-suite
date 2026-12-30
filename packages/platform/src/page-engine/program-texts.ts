/** Words of the program that no page, field, action or automation holds. Each is a `text` design, changed in the Builder under "Texts". */
export interface ProgramText {
  readonly name: string;
  readonly label: string;
  readonly category: 'Button names' | 'Choices' | 'Messages' | 'E-mail' | 'Activity timeline' | 'Intelligence View';
  readonly value: string;
  readonly description: string;
  /** What `{{name}}` in the text is filled in with. */
  readonly fills?: Readonly<Record<string, string>>;
  /** Its lines are choices, one on each. */
  readonly lines?: true;
  /** It is the name of a button or of a choice in a menu. */
  readonly isOnButton?: true;
  /** It may be empty; for any other text the usual words come back. */
  readonly mayBeEmpty?: true;
}

const button = (name: string, value: string, where: string): ProgramText => ({ name: `Button_${name}`, label: `Button: ${value}`, category: 'Button names', value, description: where, isOnButton: true });
const timeline = (name: string, value: string, label: string, isOnButton?: true): ProgramText => ({ ...(isOnButton && { isOnButton }), name: `Timeline_${name}`, label: `Activity timeline: ${label}`, category: 'Activity timeline', value, description: 'Stands in the Activities component of a record\'s page.' });
const tile = (name: string, value: string): ProgramText => ({ name: `Tile_${name}`, label: `Intelligence View: ${value.replace(' {{object}}', '')}`, category: 'Intelligence View', value, description: 'The name of this tile above the list of the Intelligence View.', ...(value.includes('{{object}}') && { fills: { object: 'the records of the list, such as "Leads"' } }) });
const EVERYWHERE = 'The name of this button in the header of records, above lists and in the menu of a row.';

export const PROGRAM_TEXTS: readonly ProgramText[] = [
  button('New', 'New', 'The name of this button above lists.'),
  button('Edit', 'Edit', EVERYWHERE),
  button('Delete', 'Delete', EVERYWHERE),
  button('Clone', 'Clone', 'The name of this button in the header of records.'),
  button('Convert', 'Convert', 'The name of this button in the header of leads.'),
  button('Find_Duplicates', 'Find Duplicates', 'The name of this button in the header of leads, contacts and accounts.'),
  button('Import', 'Import', 'The name of this button above lists.'),
  button('Printable_View', 'Printable View', 'The name of this button in the header of records and above lists.'),
  button('Email', 'Email', 'The name of this button on records.'),
  button('Send_Email', 'Write Email', 'The name of this button above lists.'),
  button('Write_Email', 'Write Email', 'The name of this button in the menu beside Email, in the Activities component of a page.'),
  button('New_Note', 'New Note', 'The name of this button on records.'),
  button('Add_to_Campaign', 'Add to Campaign', 'The name of this button on records and above lists.'),
  button('Add_to_Actionable_List', 'Add to an Actionable List', 'The name of this button on records and above lists.'),
  button('Intelligence_View', 'Intelligence View', 'The name of this button above lists.'),
  button('Assign_Label', 'Assign Label', 'The name of this button on records and above lists.'),
  button('Edit_Labels', 'Edit Labels', 'The name of this button on tasks and in the menu of a row.'),
  button('Mark_Complete', 'Mark Complete', 'The name of this button on tasks.'),
  button('Follow_Up_Task', 'Create Follow-Up Task', 'The name of this button on tasks.'),
  button('Follow_Up_Event', 'Create Follow-Up Event', 'The name of this button on tasks.'),
  {
    name: 'Subjects_Task', label: 'Subjects offered for a task', category: 'Choices', value: 'Call\nEmail\nSend Quote\nOther', lines: true, mayBeEmpty: true,
    description: 'What the field Subject of a task offers, one on each line. Any other subject can still be typed.',
  },
  {
    name: 'Subjects_Event', label: 'Subjects offered for an event', category: 'Choices', value: 'Call\nMeeting\nDemo\nOther', lines: true, mayBeEmpty: true,
    description: 'What the field Subject of an event offers, one on each line. Any other subject can still be typed.',
  },
  {
    name: 'Convert_Intro', label: 'Convert: the text at the top of the window', category: 'Messages',
    value: 'Converting a lead makes an account, a contact and, if you want, an opportunity from it. Convert a lead when you know it is a real chance. Afterwards it is no longer in the lead lists, but lead reports still count it.',
    description: 'Stands at the top of the window "Convert Lead".',
  },
  {
    name: 'email_signature_text', label: 'Signature under e-mails', category: 'E-mail', value: '', mayBeEmpty: true,
    description: 'Goes under every e-mail written in the Email window. While it is empty, no signature is added.',
    fills: { name: 'your name', title: 'your title', email: 'your e-mail address', phone: 'your phone number' },
  },
  timeline('Upcoming', 'Upcoming & Overdue', 'group of what is still to do'),
  timeline('None', 'No activities to show.\nWrite an email or plan a task to get started.', 'nothing to do'),
  timeline('More', 'Show More', 'button for older activities', true),
  timeline('No_More', 'No more past activities to load.', 'the end of the list'),
  timeline('Filtered', 'Change the filters to see more.', 'the end of a filtered list'),
  timeline('Show_All', 'Show All Activities', 'button that clears the filters', true),
  timeline('Change_Date', 'Change Date', 'first choice in the menu of a task', true),
  tile('total', 'Total {{object}}'), tile('noActivity', 'No Activity'), tile('idle', 'Idle'), tile('noUpcoming', 'No Upcoming'), tile('overdue', 'Overdue'), tile('dueToday', 'Due Today'), tile('upcoming', 'Upcoming'),
];

const BY_NAME = new Map(PROGRAM_TEXTS.map((t) => [t.name.toLowerCase(), t]));
export const programText = (name: string): ProgramText | undefined => BY_NAME.get(name.toLowerCase());

/** The words as they are in the Builder; the usual ones when there are none. */
export function textIn(labels: Readonly<Record<string, string>>, name: string): string {
  const own = labels[name];
  const usual = programText(name);
  if (own !== undefined && (own.trim() || usual?.mayBeEmpty)) return own;
  if (!usual) throw new Error(`The program has no text named ${name}.`);
  return usual.value;
}

export const linesIn = (labels: Readonly<Record<string, string>>, name: string): readonly string[] => textIn(labels, name).split('\n').map((l) => l.trim()).filter(Boolean);

const HOLE = /\{\{([^{}]*)\}\}/g;
/** The names in a text that stand for something: `{{name}}`. */
export const namesToFill = (template: string): string[] => [...template.matchAll(HOLE)].map((m) => m[1]!.trim());
export const fillIn = (template: string, values: Readonly<Record<string, string>>): string => template.replace(HOLE, (hole, name: string) => values[name.trim()] ?? hole);

/** What is wrong with a text the program fills in, before it is saved; null when it is right. */
export function textProblem(name: string, value: string): string | null {
  const text = programText(name);
  if (!text) return null;
  if (!text.mayBeEmpty && !value.trim()) return 'This text can\'t be empty.';
  const known = Object.keys(text.fills ?? {});
  const wrong = namesToFill(value).find((n) => !known.includes(n));
  if (wrong === undefined) return null;
  return `Nothing can be filled in for {{${wrong}}}. ${known.length ? `This text knows ${known.map((n) => `{{${n}}}`).join(', ')}.` : 'Nothing is filled in here.'}`;
}

/** The name of a standard button, by the name that layouts, pages and lists give it. */
const BUTTON_TEXTS: Readonly<Record<string, string>> = {
  New: 'New', Edit: 'Edit', Delete: 'Delete', Clone: 'Clone', Convert: 'Convert', FindDup: 'Find_Duplicates', Import: 'Import',
  PrintableView: 'Printable_View', SendEmail: 'Email', EmailHighlightAction: 'Email', WriteEmail: 'Write_Email', NewNote: 'New_Note', AddToCampaign: 'Add_to_Campaign', AddToActionableList: 'Add_to_Actionable_List', IntelligenceView: 'Intelligence_View',
  AssignLabel: 'Assign_Label', EditLabels: 'Edit_Labels', CompleteTask: 'Mark_Complete', FollowUpTask: 'Follow_Up_Task', FollowUpEvent: 'Follow_Up_Event',
};
/** The text that names a standard button; null for one that has its name from an action. */
export function buttonTextName(button: string, on: 'record' | 'list' = 'record'): string | null {
  if (on === 'list' && button === 'SendEmail') return 'Button_Send_Email';
  return Object.hasOwn(BUTTON_TEXTS, button) ? `Button_${BUTTON_TEXTS[button]}` : null;
}
export function buttonText(labels: Readonly<Record<string, string>>, button: string, on: 'record' | 'list' = 'record'): string | null {
  const name = buttonTextName(button, on);
  return name === null ? null : textIn(labels, name);
}
