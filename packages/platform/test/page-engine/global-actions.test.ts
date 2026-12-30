import { expect, it } from 'vitest';
import { actionSettingsOf, GLOBAL_ACTIONS, globalActionsOf } from '../../src/page-engine/index.js';

it('the "+" menu is the app\'s own choice and order; without one it has all of them', () => {
  const names = (body: unknown) => globalActionsOf(body).map((a) => a.name);
  expect(names({})).toEqual(GLOBAL_ACTIONS.map((a) => a.name));
  expect(names({ globalActions: ['SendEmail', 'Gone', 'NewTask'] })).toEqual(['SendEmail', 'NewTask']);
  expect(names({ globalActions: [] })).toEqual([]);
});

it('an e-mail button has a template and a subject of its own', () => {
  expect(actionSettingsOf({ type: 'SendEmail', settings: { template: 'First_Contact' } })).toEqual({ template: 'First_Contact', subject: '' });
  expect(actionSettingsOf({ type: 'SendEmail', settings: { template: ' ', subject: 'Hello' } })).toEqual({ template: '', subject: 'Hello' });
  expect(actionSettingsOf({ type: 'Create' })).toEqual({});
});
