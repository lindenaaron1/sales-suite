/** The pictures an AI can choose from, by a word for what they show. The records of an object show theirs on a coloured tile, an app shows its own on its colour. */
const OBJECT_PICTURES = {
  heart: 1, fan: 2, sun: 3, leaf: 5, lightning: 9, star: 11, box: 13, handshake: 14, people: 15, bank: 16, money_bag: 17, contract: 18, wrench: 19, airplane: 20, computer: 21, phone: 22, envelope: 23, building: 24,
  alarm_clock: 25, flag: 26, laptop: 27, tablet: 28, satellite: 30, car: 31, factory: 32, desk: 33, bug: 34, microphone: 35, train: 36, bridge: 37, camera: 38, telescope: 39, credit_card: 40, cash: 41, archive: 42,
  diamond: 43, hammer: 44, ticket: 45, stamp: 46, trophy: 48, tent: 50, apple: 51, football: 52, bell: 53, ferry: 54, book: 55, bottle: 56, cube: 57, umbrella: 60, castle: 61, certificate: 62, chip: 63, compass: 64,
  cup: 65, dice: 66, gears: 67, globe: 68, guitar: 69, saw: 70, headphones: 71, balloon: 74, keys: 76, lock: 77, map: 78, tape_measure: 79, motorbike: 80, music: 81, whistle: 82, pencil: 83, speaker: 84,
  house_sign: 85, first_aid: 86, safe: 87, sailboat: 88, scales: 90, shield: 91, ship: 92, shopping_cart: 93, stethoscope: 94, stopwatch: 95, signpost: 96, thermometer: 97, truck: 98, television: 99, bars: 102, team: 103,
  map_pin: 106, house: 107, gauge: 109, smartphone: 110, worker: 111, chat: 112,
} as const;

export type ObjectIcon = keyof typeof OBJECT_PICTURES;
export const OBJECT_ICONS = Object.keys(OBJECT_PICTURES) as [ObjectIcon, ...ObjectIcon[]];
export const objectIcon = (word: ObjectIcon): string => `custom:custom${OBJECT_PICTURES[word]}`;

const APP_PICTURES = {
  home: 'home', building: 'company', people: 'people', team: 'groups', person: 'user', money_bag: 'moneybag', money: 'money', calendar: 'event', clock: 'clock', pie_chart: 'chart', graph: 'graph', bars: 'metrics',
  shopping_bag: 'shopping_bag', package: 'package', education: 'education', book: 'knowledge_base', map: 'location', world: 'world', light_bulb: 'light_bulb', note: 'note', notebook: 'notebook', phone: 'call', envelope: 'email',
  chat: 'chat', camera: 'photo', brush: 'brush', palette: 'palette', shield: 'shield', puzzle: 'puzzle', star: 'favorite', hammer: 'thunder', wrench: 'custom_apps', gear: 'settings', signpost: 'signpost', hiker: 'trail',
  layers: 'layers', news: 'news', target: 'campaign', bear: 'animal_and_nature', board: 'kanban', checklist: 'task', flag: 'priority', lock: 'lock', bucket: 'bucket', badge: 'identity', person_on_map: 'resource_territory',
  thumbs_up: 'like', anchor: 'anchor', compass: 'topic', smile: 'smiley_and_people', computer: 'desktop', trend: 'trending',
} as const;

export type AppIcon = keyof typeof APP_PICTURES;
export const APP_ICONS = Object.keys(APP_PICTURES) as [AppIcon, ...AppIcon[]];
export const appIcon = (word: AppIcon): string => `utility:${APP_PICTURES[word]}`;
