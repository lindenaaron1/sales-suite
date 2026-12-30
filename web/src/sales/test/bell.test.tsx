// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { AiAsk, WaitingRun } from '../../../../packages/platform/src/api.js';
import { buttons, crmWith, draw, press, SESSION } from '../../../test/dom';
import { CrmError } from '../api/client';
import { Header } from '../shell/Header';

const RUN: WaitingRun = { id: 'd1', text: 'The automation "Tidy" has stopped before it deletes\n1 Lead: "Stone"', confirmed: 7 };

/** The bar at the top for somebody with these permissions; gives what it asked for. */
async function bar(permissions: readonly string[], answer: () => Promise<readonly WaitingRun[]>, asks: readonly AiAsk[] = []): Promise<string[]> {
  const asked: string[] = [];
  const crm = crmWith({ aiAsks: async () => asks, answerAi: async (id: number, yes: boolean) => { asked.push(`${id} ${yes}`); return []; }, notices: async () => { asked.push('notices'); return []; }, recent: async () => [], flowsWaiting: () => { asked.push('waiting'); return answer(); } });
  const session = { ...SESSION, user: { ...SESSION.user, permissions } };
  await draw(<Header page={{} as never} path="/sales" favourites={[]} onFavourites={() => undefined} density="comfy" onDensity={() => undefined} builder={null} />, crm, session);
  return asked;
}

describe('the bell', () => {
  it('asks an admin whether an automation that waits may go on', async () => {
    const asked = await bar(['sales.use', 'users.manage'], async () => [RUN]);
    expect(asked).toContain('waiting');
    await press(document.querySelector('[aria-label^="Notifications"], [title^="Notifications"]')!);
    expect(document.body.textContent).toContain('1 Lead: "Stone"');
    expect(buttons('Let it go on')).toHaveLength(1);
  });

  it('asks everybody about what their own AI program waits for, and sends the answer', async () => {
    const asked = await bar(['sales.use', 'Lead.see'], async () => [], [{ id: 5, text: 'Your AI wants to delete\nthe object "Boat" (Boat__c)' }]);
    await press(document.querySelector('[aria-label^="Notifications"], [title^="Notifications"]')!);
    expect(document.body.textContent).toContain('the object "Boat" (Boat__c)');
    expect(document.body.textContent).toContain('May it do this?');
    await press(buttons('Yes, do it')[0]!);
    expect(asked).toContain('5 true');
    expect(document.body.textContent).toContain('You have no notifications.');
  });

  it('never asks for that for somebody who may not answer, also not when it is opened', async () => {
    const asked = await bar(['sales.use', 'app-builder.use', 'Lead.see'], async () => { throw new CrmError(403, 'Only an admin can do this.'); });
    await press(document.querySelector('[aria-label^="Notifications"], [title^="Notifications"]')!);
    expect(asked).toContain('notices');
    expect(asked).not.toContain('waiting');
    expect(document.body.textContent).toContain('You have no notifications.');
  });
});
