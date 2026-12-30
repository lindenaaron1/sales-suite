import type { RunContext } from '@sales-suite/platform';
import type { Records } from '@sales-suite/platform/records';
import { today } from '../core/clock.js';

export const ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/;

export interface WrittenEmail {
  /** The record it is about. */
  readonly object: string;
  readonly id: string;
  readonly from: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly bcc?: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
}

/** Keeps an e-mail on its record: a completed task for the timeline and the message itself. `tx` is a transaction in the name of its writer. */
export async function keepEmail(tx: RunContext, records: Records, mail: WrittenEmail): Promise<string> {
  const { user, now } = tx;
  const { object, id, subject, text, html = '' } = mail;
  const person = object === 'Lead' || object === 'Contact';
  const task = await records.create(tx, 'Task', {
    Subject: `Email: ${subject}`.slice(0, 255), Status: 'Completed', Priority: 'Normal', Type: 'Email', TaskSubtype: 'Email', ActivityDate: today(tx), OwnerId: user.id,
    Description: text.slice(0, 32_000), [person ? 'WhoId' : 'WhatId']: id,
  });
  return (await records.create(tx, 'EmailMessage', {
    Subject: subject.slice(0, 255), [person ? 'WhoId' : 'RelatedToId']: id, ActivityId: task.id, FromAddress: mail.from, ToAddress: mail.to.join('; '), CcAddress: mail.cc?.join('; ') || null,
    BccAddress: mail.bcc?.join('; ') || null, HtmlBody: html && html.length <= 131_072 ? html : null, TextBody: text.slice(0, 131_072), MessageDate: now.toISOString(), Status: 'Not Sent',
  })).id;
}
