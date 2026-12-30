import type { Db, Platform, RecordValues, RunContext, UserContext } from '@sales-suite/platform';
import { inTransaction } from '@sales-suite/platform/db';
import { chooseCurrency } from '@sales-suite/platform/money';
import { rightsOf, SOLO_RIGHTS, type Rights } from '../team/rights.js';
import { TEAM_CURRENCY, TEAM_ZONE, teamOf, type Team } from '../team/state.js';
import { COMPUTER_ZONE, isZone } from './clock.js';

/** A person who works with this program, with their User record and what they may do. */
export interface SalesUser extends UserContext {
  readonly rights: Rights;
}

/** The server itself, for work no person asked for. */
export const SYSTEM_USER: UserContext = { id: 'system', role: 'system', values: {}, timeZone: COMPUTER_ZONE };

/** The user name of the person a new installation starts with. It stays theirs when a team is turned on: sign-in names are kept with the team. */
export const OWNER_NAME = 'owner';
/** The pages keep the choice under this key, such as `EUR`. */
export const CURRENCY_SETTING = 'currency';

const zoneOf = (value: unknown): string => (typeof value === 'string' && value !== '' && isZone(value) ? value : COMPUTER_ZONE);

/**
 * Who works with this program. Without a team there is no sign-in: whoever reaches the program on their own computer is the owner, with
 * every right. In a team each person has a row beside their User record, and what they may do is worked out anew each time.
 */
export class Users {
  #id: string | null = null;
  #zone = COMPUTER_ZONE;

  constructor(private readonly platform: Platform) {}

  /** The time zone of the program as it was last read: the owner's, and in a team the one an admin chose. The server's own work goes by it too. */
  get timeZone(): string {
    return this.#zone;
  }

  /** The one person of a program without a team. In a team: the person who turned it on, with the rights they have there now. */
  async owner(db: Db, team?: Team): Promise<SalesUser> {
    const state = team ?? await teamOf(db);
    if (state.ownerId !== null && state.ownerId !== this.#id) this.#id = null;
    this.#id ??= await this.#find(db, state.ownerId);
    const values = this.#id && await this.#values(db, this.#id);
    if (!this.#id || !values) {
      this.#id = null;
      throw new Error('The User record of the owner is missing.');
    }
    if (state.mode !== 'solo') {
      const rights = await rightsOf(db, this.#id);
      return { id: this.#id, role: rights.role, values, timeZone: this.#teamZone(state), rights };
    }
    this.#zone = zoneOf(values['TimeZoneSidKey']);
    return { id: this.#id, role: 'owner', values, timeZone: this.#zone, rights: SOLO_RIGHTS };
  }

  /** At every start: makes the owner's User record when there is none, and writes down whose it is. */
  async ensureOwner(db: Db): Promise<SalesUser> {
    await inTransaction(db, async (tx) => {
      // Two servers that start together must not make two.
      await tx.query('SELECT pg_advisory_xact_lock(4015510)');
      const { ownerId } = await teamOf(tx);
      const found = await this.#find(tx, ownerId)
        ?? (await this.platform.records.create(this.#context(tx), 'User', { LastName: 'Owner', Username: OWNER_NAME, Alias: OWNER_NAME, IsActive: true })).id;
      if (found !== ownerId) await tx.query('UPDATE team_state SET owner_id = $1', [found]);
    });
    this.#id = null;
    return this.owner(db);
  }

  /** Reads the currency chosen in Settings: at the start, and after a change. In a team it is one for everybody. */
  async readCurrency(db: Db, { id }: Pick<SalesUser, 'id'>): Promise<void> {
    const team = await teamOf(db);
    if (team.mode !== 'solo') return chooseCurrency(team.settings[TEAM_CURRENCY]);
    const { rows } = await db.query<{ value: unknown }>('SELECT value FROM crm_own_settings WHERE user_id = $1 AND key = $2', [id, CURRENCY_SETTING]);
    chooseCurrency(rows[0]?.value);
  }

  /** For work that goes on in the name of the person who started it. Null for somebody who is switched off or not known: the work stops. */
  async byId(db: Db, id: string, team?: Team): Promise<SalesUser | null> {
    const state = team ?? await teamOf(db);
    if (state.mode === 'solo') {
      const owner = await this.owner(db, state);
      return owner.id === id ? owner : null;
    }
    const { rows: [person] } = await db.query<{ state: string }>('SELECT state FROM team_people WHERE user_id = $1', [id]);
    if (!person || person.state === 'off') return null;
    const [values, rights] = await Promise.all([this.#values(db, id), rightsOf(db, id)]);
    return values && { id, role: rights.role, values, timeZone: this.#teamZone(state), rights };
  }

  /** The User record with this user name, whoever it is. */
  async idOfUserName(db: Db, userName: string): Promise<string | null> {
    const { records } = await this.platform.records.query(this.#context(db), { object: 'User', fields: ['Id'], filters: [{ field: 'Username', operator: 'equals', value: userName, literal: true }], limit: 1 });
    return records[0]?.id ?? null;
  }

  #teamZone(team: Team): string {
    this.#zone = zoneOf(team.settings[TEAM_ZONE]);
    return this.#zone;
  }

  /** The record that the team's row names; in an installation from before there was such a row, the one with the first user name. */
  async #find(db: Db, ownerId: string | null): Promise<string | null> {
    if (ownerId !== null && await this.#values(db, ownerId)) return ownerId;
    return this.idOfUserName(db, OWNER_NAME);
  }

  async #values(db: Db, id: string): Promise<RecordValues | null> {
    const record = await this.platform.records.get(this.#context(db), 'User', id);
    return record && { ...record.values, Id: record.id };
  }

  #context(db: Db): RunContext {
    return this.platform.context(SYSTEM_USER, 'job', db);
  }
}
