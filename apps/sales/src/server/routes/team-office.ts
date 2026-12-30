import type { OfficeView } from '@sales-suite/platform/team-api';
import { writeLog } from '../team/log.js';
import { nameOf } from '../team/people.js';
import { endEverySession } from '../team/sessions.js';
import { proveAgain } from '../team/sign-in.js';
import { newTeamId } from '../team/state.js';
import { routesFor, type SalesCall } from '../http/route.js';

type Network = NonNullable<OfficeView['otherNetworks']>[number];
/** One network as the page names it. What is not a text of the kind is left out. */
function networkIn(value: unknown): Partial<Network> {
  const { card, address, range } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    ...(typeof card === 'string' && card.length > 0 && card.length <= 200 && { card }),
    ...(typeof address === 'string' && /^[0-9.]{7,15}$/.test(address) && { address }),
    ...(typeof range === 'string' && /^[0-9./]{9,18}$/.test(range) && { range }),
  };
}
/** The networks that a question about this computer named: only whole ones, and not more than a computer is ever in. */
function networksIn(value: unknown): Network[] {
  const whole = (one: Partial<Network>): one is Network => one.card !== undefined && one.address !== undefined && one.range !== undefined;
  return (Array.isArray(value) ? value.slice(0, 16) : []).map(networkIn).filter(whole);
}
const named = (networks: readonly Partial<Network>[]): string => networks.map(({ card, address, range }) => [card?.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 60), address, range].filter((one) => one !== undefined).join(', ')).filter((one) => one !== '').join('; ');

/** For admins; where one person works alone, for them. The main computer of an office: whether the others can reach it, keeping it awake, and the text that connects one more computer. Turning the team on and off belongs to the sign-in. */
export const teamOfficeRoutes = routesFor('page', [
  {
    method: 'GET', path: '/team/office', need: 'admin',
    async run(call: SalesCall): Promise<OfficeView> {
      return call.core.office.view();
    },
  },
  {
    method: 'PUT', path: '/team/office', need: 'admin',
    async run(call: SalesCall): Promise<OfficeView> {
      await call.core.office.setKeepAwake(call.body.bool('keepAwake'));
      return call.core.office.view();
    },
  },
  {
    method: 'GET', path: '/team/office/connection', need: 'admin',
    async run(call: SalesCall): Promise<{ readonly text: string }> {
      return { text: await call.core.office.joinText(null) };
    },
  },
  // The next three change whom the door lets in. They are done at the main computer itself: the office refuses them through its door.
  {
    method: 'POST', path: '/team/office/here', need: 'admin',
    async run({ core, user, visit, body }: SalesCall): Promise<OfficeView> {
      // The networks that the question named are the office with this answer, and no other one.
      const networks = networksIn(body.raw('networks'));
      const also = networks.length === 0 ? '' : ` The network named in the question counts as a network of the office: ${named(networks)}.`;
      // The admin says that this is the main computer it always was: nothing changes for the others.
      if (body.bool('same', false)) {
        if (await core.office.confirmSame(networks)) await writeLog(core.db, { at: core.now(), who: user.id, what: 'office-changed', text: `${await nameOf(core, core.db, user.id)} said that this computer is still the main computer of the team. Sales Suite could not tell by itself.${also}`, address: visit.address });
        return core.office.view();
      }
      if (await core.office.confirmHere(networks)) await writeLog(core.db, { at: core.now(), who: user.id, what: 'office-changed', text: `${await nameOf(core, core.db, user.id)} said that this computer is the main computer of the team now. Everybody joins again with a new text.${also}`, address: visit.address });
      return core.office.view();
    },
  },
  {
    method: 'POST', path: '/team/office/network', need: 'admin',
    async run({ core, user, visit, body }: SalesCall): Promise<OfficeView> {
      // One network, as the page showed it: its card, this computer's address there, and the range of addresses.
      const which = networkIn({ card: body.raw('card'), address: body.raw('address'), range: body.raw('range') });
      const shown = named([which]);
      if (await core.office.confirmNetwork(which)) await writeLog(core.db, { at: core.now(), who: user.id, what: 'office-changed', text: `${await nameOf(core, core.db, user.id)} said that the network this computer is in now${shown === '' ? '' : ` (${shown})`} is a network of the office.`, address: visit.address });
      return core.office.view();
    },
  },
  {
    method: 'POST', path: '/team/office/new-connection', need: 'admin',
    async run({ core, body, visit }: SalesCall): Promise<OfficeView> {
      // After the password and a code, as for turning the team off: this puts everybody out.
      const person = await proveAgain(core, body.raw('password'), body.raw('code'), visit);
      await core.office.newConnection(newTeamId());
      // A computer that was stolen may still be signed in: every session but this one ends. Everybody signs in again after they have joined again.
      await endEverySession(core.db, visit.session?.hash ?? null);
      await writeLog(core.db, { at: core.now(), who: person.userId, what: 'office-changed', text: `${await nameOf(core, core.db, person.userId)} made a new connection for the team. Everybody has to leave the team, join again with a new text and sign in again.`, address: visit.address });
      return core.office.view();
    },
  },
]);
