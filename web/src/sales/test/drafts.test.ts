import { describe, expect, it } from 'vitest';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import { startKind } from '../fields/use-lookup-kind';
import { unreadable } from '../lists/cells';
import { reasonsOf, snagText } from '../lists/use-drafts';

const BIKES = { fields: [{ name: 'Labour__c', label: 'Labour', type: 'currency' }, { name: 'Email', label: 'Email', type: 'email' }] } as unknown as DescribeView;

describe('the kind of record that a lookup looks for first', () => {
  it('is contacts or accounts, then what the person chose last', () => {
    expect(startKind(['Lead', 'Contact'], null)).toBe('Contact');
    expect(startKind(['Opportunity', 'Account', 'Bike__c'], null)).toBe('Account');
    expect(startKind(['Lead', 'Contact'], 'Lead')).toBe('Lead');
    // What was chosen before may be an object that is gone by now.
    expect(startKind(['Shop__c', 'Bike__c'], 'Gone__c')).toBe('Shop__c');
    expect(startKind([], null)).toBeNull();
  });
});

describe('a refused row of a list', () => {
  it('gives one line for each reason, with the name of its field', () => {
    const reasons = reasonsOf([
      { field: null, code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Labour above 500 is not allowed.' },
      { field: 'Labour__c', code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'At most 500, please.' },
      { field: 'Email', code: 'INVALID_EMAIL_ADDRESS', message: 'Email: invalid email address: x' },
    ], BIKES);
    expect(reasons.split('\n')).toEqual(['Labour above 500 is not allowed.', 'Labour: At most 500, please.', 'Email: invalid email address: x']);
    expect(snagText({ a: reasons })).toBe(`This could not be saved.\n${reasons}`);
    expect(reasonsOf([], BIKES)).toBe('This record could not be saved.');
  });

  it('points to the marks when there are many reasons', () => {
    expect(snagText({ a: 'one', b: 'two', c: 'three' })).toBe('This could not be saved.\nClick the red mark of a row to read what to fix.');
  });

  it('puts what can\'t be read in two cells on two lines', () => {
    expect(unreadable({ a: { Labour__c: { values: {}, names: {}, problem: 'Enter a number.' }, Email: { values: {}, names: {}, problem: 'Enter an address.' } } }, BIKES)).toEqual({ a: 'Labour: Enter a number.\nEmail: Enter an address.' });
  });
});
