import type { PageType, TemplateDef, TemplateRegion } from './types.js';

const region = (name: string, label: string, row: number, columns: number, look?: 'group'): TemplateRegion => ({ name, label, row, columns, ...(look && { look }) });
const HEADER = region('header', 'Header', 0, 12);
const SUBHEADER = region('subheader', 'Subheader', 1, 12);

const PHONE = 'Supported form factors: desktop, tablet, and phone.';
const DESKTOP = 'Supported form factor: desktop.';

interface Plan {
  readonly name: string;
  readonly label: string;
  readonly text: string;
  readonly regions: readonly TemplateRegion[];
  readonly desktopOnly?: boolean;
}

const make = (page: PageType) => ({ name, label, text, regions, desktopOnly }: Plan): TemplateDef => ({
  name, label, regions, pages: [page], formFactors: desktopOnly ? 'Desktop' : 'Desktop and phone', description: `${text} ${desktopOnly ? DESKTOP : PHONE}`,
  ...(desktopOnly && { pinned: true }),
});

const RECORD: readonly TemplateDef[] = ([
  {
    name: 'flexipage:recordHomeSingleColHeaderGroupedTemplateDesktop', label: 'Grouped Header and One Region',
    text: 'Full-width header that displays components as a group, above a single main region. On a phone, the regions stack vertically.',
    regions: [region('header', 'Header', 0, 12, 'group'), region('main', 'Main Region', 1, 12)],
  },
  {
    name: 'flexipage:recordHomeLeftSidebarTemplateDesktop', label: 'Header and Left Sidebar',
    text: 'Full-width header above a left sidebar and main region. On a phone, the regions stack vertically.',
    regions: [HEADER, region('sidebar', 'Left Sidebar', 1, 4), region('main', 'Main Region', 1, 8)],
  },
  {
    name: 'flexipage:recordHomeSingleColTemplateDesktop', label: 'Header and One Region',
    text: 'Full-width header above a single main region. On a phone, the regions stack vertically.',
    regions: [HEADER, region('main', 'Main Region', 1, 12)],
  },
  {
    name: 'flexipage:recordHomeTemplateDesktop', label: 'Header and Right Sidebar',
    text: 'Full-width header above a main region and right sidebar. On a phone, the regions stack vertically.',
    regions: [HEADER, region('main', 'Main Region', 1, 8), region('sidebar', 'Right Sidebar', 1, 4)],
  },
  {
    name: 'flexipage:recordHomeThreeColEqualHeaderTemplateDesktop', label: 'Header and Three Regions',
    text: 'Full-width header above three equal-width regions. On a tablet, some columns may stack vertically. On a phone, the regions stack vertically.',
    regions: [HEADER, region('leftcol', 'Left Region', 1, 4), region('centercol', 'Center Region', 1, 4), region('rightcol', 'Right Region', 1, 4)],
  },
  {
    name: 'flexipage:recordHomeTwoColEqualHeaderTemplateDesktop', label: 'Header and Two Equal Regions',
    text: 'Full-width header above two equal-width regions. On a phone, the regions stack vertically.',
    regions: [HEADER, region('leftcol', 'Left Region', 1, 6), region('rightcol', 'Right Region', 1, 6)],
  },
  {
    name: 'flexipage:recordHomeWithSubheaderLeftSidebarTemplateDesktop', label: 'Header, Subheader, Left Sidebar',
    text: 'Full-width header and a narrower subheader above a left sidebar and main region. On a phone, the regions stack vertically.',
    regions: [HEADER, SUBHEADER, region('sidebar', 'Left Sidebar', 2, 4), region('main', 'Main Region', 2, 8)],
  },
  {
    name: 'flexipage:recordHomeWithSubheaderTemplateDesktop', label: 'Header, Subheader, Right Sidebar',
    text: 'Full-width header and a narrower subheader above a main region and right sidebar. On a phone, the regions stack vertically.',
    regions: [HEADER, SUBHEADER, region('main', 'Main Region', 2, 8), region('sidebar', 'Right Sidebar', 2, 4)],
  },
  {
    name: 'flexipage:recordHomeSingleColNoHeaderTemplateDesktop', label: 'One Region', text: 'Full-width single main region.',
    regions: [region('main', 'Main Region', 0, 12)],
  },
  {
    name: 'flexipage:recordHomePinnedHeaderTemplateDesktop', label: 'Pinned Header', desktopOnly: true,
    text: 'Full-width header and two sidebars with fixed proportional widths. In console apps, the header stays pinned for subtabs.',
    regions: [HEADER, region('leftsidebar', 'Left Sidebar', 1, 3), region('main', 'Main Region', 1, 6), region('rightsidebar', 'Right Sidebar', 1, 3)],
  },
  {
    name: 'flexipage:recordHomePinnedHeaderLeftSidebarTwoColTemplateDesktop', label: 'Pinned Header and Left Sidebar (2 regions)', desktopOnly: true,
    text: 'Full-width header and a left sidebar with a fixed proportional width. In console apps, the header and left sidebar stay pinned for subtabs.',
    regions: [HEADER, region('leftsidebar', 'Left Sidebar', 1, 4), region('main', 'Main Region', 1, 8)],
  },
  {
    name: 'flexipage:recordHomePinnedHeaderLeftSidebarThreeColTemplateDesktop', label: 'Pinned Header and Left Sidebar (3 regions)', desktopOnly: true,
    text: 'Full-width header and two sidebars with fixed proportional widths. In console apps, the header and left sidebar stay pinned for subtabs.',
    regions: [HEADER, region('leftsidebar', 'Left Sidebar', 1, 3), region('main', 'Main Region', 1, 6), region('rightsidebar', 'Right Sidebar', 1, 3)],
  },
  {
    name: 'flexipage:recordHomePinnedLeftSidebarTwoColTemplateDesktop', label: 'Pinned Left Sidebar (2 regions)', desktopOnly: true,
    text: 'A main region and a left sidebar with a fixed proportional width. In console apps, the left sidebar stays pinned for subtabs.',
    regions: [region('leftsidebar', 'Left Sidebar', 0, 4), region('main', 'Main Region', 0, 8)],
  },
  {
    name: 'flexipage:recordHomePinnedLeftSidebarThreeColTemplateDesktop', label: 'Pinned Left Sidebar (3 regions)', desktopOnly: true,
    text: 'A main region and two sidebars with fixed proportional widths. In console apps, the left sidebar stays pinned for subtabs.',
    regions: [region('leftsidebar', 'Left Sidebar', 0, 3), region('main', 'Main Region', 0, 6), region('rightsidebar', 'Right Sidebar', 0, 3)],
  },
  {
    name: 'flexipage:recordHomePinnedBothSidebarsTemplateDesktop', label: 'Pinned Left and Right Sidebars', desktopOnly: true,
    text: 'A main region and two sidebars with fixed proportional widths. In console apps, both sidebars stay pinned for subtabs.',
    regions: [region('leftsidebar', 'Left Sidebar', 0, 3), region('main', 'Main Region', 0, 6), region('rightsidebar', 'Right Sidebar', 0, 3)],
  },
  {
    name: 'flexipage:recordHomePinnedRightSidebarThreeColTemplateDesktop', label: 'Pinned Right Sidebar (3 regions)', desktopOnly: true,
    text: 'A main region and two sidebars with fixed proportional widths. In console apps, the right sidebar stays pinned for subtabs.',
    regions: [region('leftsidebar', 'Left Sidebar', 0, 3), region('main', 'Main Region', 0, 6), region('rightsidebar', 'Right Sidebar', 0, 3)],
  },
  {
    name: 'flexipage:recordHomePrintableViewTemplateDesktop', label: 'Printable View', desktopOnly: true,
    text: 'Full-width region with optional header and footer regions.',
    regions: [HEADER, region('main', 'Main Region', 1, 12), region('footer', 'Footer', 2, 12)],
  },
  {
    name: 'flexipage:recordHomeThreeColTemplateDesktop', label: 'Three Regions',
    text: 'A main region and two sidebars with fixed proportional widths. On a phone, the regions stack vertically.',
    regions: [region('leftsidebar', 'Left Sidebar', 0, 3), region('main', 'Main Region', 0, 6), region('rightsidebar', 'Right Sidebar', 0, 3)],
  },
] satisfies Plan[]).map(make('RecordPage'));

const HOME: readonly TemplateDef[] = ([
  {
    name: 'home:desktopTemplate', label: 'Standard Home Page',
    text: 'A full-width top region above two equal-width regions, with a right sidebar.',
    // The sidebar runs the whole height beside the other three.
    regions: [region('top', 'Top Region', 0, 8), region('bottomLeft', 'Bottom Left Region', 1, 4), region('bottomRight', 'Bottom Right Region', 1, 4), region('sidebar', 'Right Sidebar', 0, 4)],
  },
  { name: 'home:oneColTemplateDesktop', label: 'One Region', text: 'Full-width single main region.', regions: [region('main', 'Main Region', 0, 12)] },
  {
    name: 'home:headerTwoColTemplateDesktop', label: 'Header and Two Regions', text: 'Full-width header above a main region and right sidebar.',
    regions: [HEADER, region('main', 'Main Region', 1, 8), region('sidebar', 'Right Sidebar', 1, 4)],
  },
  {
    name: 'home:headerTwoColLeftSidebarTemplateDesktop', label: 'Header and Left Sidebar', text: 'Full-width header above a left sidebar and main region.',
    regions: [HEADER, region('sidebar', 'Left Sidebar', 1, 4), region('main', 'Main Region', 1, 8)],
  },
  {
    name: 'home:threeColTemplateDesktop', label: 'Three Regions', text: 'Three equal-width regions.',
    regions: [region('leftcol', 'Left Region', 0, 4), region('centercol', 'Center Region', 0, 4), region('rightcol', 'Right Region', 0, 4)],
  },
  {
    name: 'home:headerThreeColTemplateDesktop', label: 'Header and Three Regions', text: 'Full-width header above three equal-width regions.',
    regions: [HEADER, region('leftcol', 'Left Region', 1, 4), region('centercol', 'Center Region', 1, 4), region('rightcol', 'Right Region', 1, 4)],
  },
] satisfies Plan[]).map(make('HomePage'));

const APP: readonly TemplateDef[] = ([
  { name: 'flexipage:defaultAppHomeTemplate', label: 'One Region', text: 'Full-width single main region.', regions: [region('main', 'Main Region', 0, 12)] },
  {
    name: 'flexipage:appHomeTemplateTwoColumns', label: 'Two Regions', text: 'Two equal-width regions.',
    regions: [region('region1', 'Region 1', 0, 6), region('region2', 'Region 2', 0, 6)],
  },
  {
    name: 'flexipage:appHomeTemplateHeaderTwoColumns', label: 'Header and Two Regions', text: 'Full-width header above two equal-width regions.',
    regions: [HEADER, region('region1', 'Region 1', 1, 6), region('region2', 'Region 2', 1, 6)],
  },
  {
    name: 'flexipage:appHomeTemplateMainRightSidebar', label: 'Main Region and Right Sidebar', text: 'A main region and a right sidebar.',
    regions: [region('main', 'Main Region', 0, 8), region('sidebar', 'Right Sidebar', 0, 4)],
  },
  {
    name: 'flexipage:appHomeTemplateMainLeftSidebar', label: 'Main Region and Left Sidebar', text: 'A left sidebar and a main region.',
    regions: [region('sidebar', 'Left Sidebar', 0, 4), region('main', 'Main Region', 0, 8)],
  },
  {
    name: 'flexipage:appHomeTemplateThreeColumns', label: 'Three Regions', text: 'Three equal-width regions.',
    regions: [region('region1', 'Region 1', 0, 4), region('region2', 'Region 2', 0, 4), region('region3', 'Region 3', 0, 4)],
  },
  {
    name: 'flexipage:appHomeTemplateHeaderThreeColumns', label: 'Header and Three Regions', text: 'Full-width header above three equal-width regions.',
    regions: [HEADER, region('region1', 'Region 1', 1, 4), region('region2', 'Region 2', 1, 4), region('region3', 'Region 3', 1, 4)],
  },
] satisfies Plan[]).map(make('AppPage'));

export const TEMPLATES: readonly TemplateDef[] = [...RECORD, ...HOME, ...APP];

const byName = new Map(TEMPLATES.map((t) => [t.name, t]));

export const templateNamed = (name: string): TemplateDef | undefined => byName.get(name);
export const templatesFor = (page: PageType): readonly TemplateDef[] => TEMPLATES.filter((t) => t.pages.includes(page));

/** Change Template: the current one is left out, and so are the desktop-only ones. */
export const templatesToChangeTo = (page: PageType, current: string): readonly TemplateDef[] => templatesFor(page).filter((t) => t.name !== current && !t.pinned);
