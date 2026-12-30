import type { RunContext } from '@sales-suite/platform';
import type { InvocableAction } from '@sales-suite/platform/automation';
import type { Core } from '../core/core.js';
import { NotAllowedError } from '../core/not-allowed.js';
import { ADDRESS } from '../records/keep-email.js';
import { each, SKIPPED, skipped, text, type Inputs } from './calls.js';
import { coreActions } from './core-actions.js';
import { writeMail } from './email.js';

const CATEGORY = 'Sales Suite';
const MOST_ADDRESSES = 5;

/**
 * What an Action element of an automation can do. This program sends nothing: an e-mail is written down, with everything
 * a sending program would need. Because of an import (`ctx.within`) none is written; the output `skipped` tells it.
 */
export function flowActions(core: () => Core): readonly InvocableAction[] {
  return [
    ...coreActions(core),
    {
      type: 'emailSimple', name: 'emailSimple', label: 'Send Email', category: CATEGORY, importOutputs: { skipped: true },
      description: 'Writes down a plain e-mail. This program sends no e-mail: you find what it would have sent under Settings, Written E-Mails, and on the record. It refuses an address that opted out of e-mail. Because of an import nothing is written, and Skipped is true.',
      inputs: [
        { name: 'emailAddresses', label: 'Recipient Address List', type: 'string', required: true, description: 'At most five addresses, with commas between them.' },
        { name: 'emailSubject', label: 'Subject', type: 'string', required: true },
        { name: 'emailBody', label: 'Body', type: 'textarea', required: true },
        { name: 'relatedRecordId', label: 'Related Record ID', type: 'string', description: 'The record it is about, such as a lead or a record of your own object. The e-mail is kept there, unless that object has no activities.' },
      ],
      outputs: [skipped],
      run: each(core, (ctx, inputs) => simpleEmail(core(), ctx, inputs)),
    },
  ];
}

async function simpleEmail(core: Core, ctx: RunContext, inputs: Inputs): Promise<typeof SKIPPED | void> {
  if (ctx.within) return SKIPPED;
  const to = [...new Set(text(inputs['emailAddresses']).split(/[,;]/).map((a) => a.trim()).filter((a) => a !== ''))];
  if (to.length === 0) throw new NotAllowedError('There is no address to write to.');
  if (to.length > MOST_ADDRESSES) throw new NotAllowedError(`Send Email takes at most ${MOST_ADDRESSES} addresses.`);
  if (to.some((a) => !ADDRESS.test(a))) throw new NotAllowedError('One of the addresses is not a complete e-mail address.');
  await writeMail(core, ctx, { to, subject: text(inputs['emailSubject']), text: text(inputs['emailBody']), relatedTo: text(inputs['relatedRecordId']) || null });
}
