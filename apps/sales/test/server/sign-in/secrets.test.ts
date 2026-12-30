import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Answer } from '../world.js';
import { addPerson, appCode, Browser, codeOf, join, later, OTHER_PASSWORD, PASSWORD, setUp, proof, signIn, teamWorld, THIRD_PASSWORD, tokenOf, turnOn, type Member, type TeamWorld } from './world.js';

let world: TeamWorld;
let admin: Member;
let robin: Member;
/** Everything that would let somebody in, or help them to: gathered while a team does what teams do. */
const secrets = new Set<string>();
/** Every answer that refused something. */
const refusals: Answer[] = [];
/** Every answer to a question that anybody signed in can ask again. */
const lists: Answer[] = [];

const keep = (...values: (string | undefined)[]): void => { for (const value of values) if (value) secrets.add(value); };
const cookiesOf = (browser: Browser): string[] => browser.lines.map((line) => line.slice(line.indexOf('=') + 1, line.indexOf(';'))).filter((value) => value.length > 20);
const refused = async (answer: Promise<Answer>): Promise<Answer> => {
  const got = await answer;
  if (got.status < 400) throw new Error(`This was expected to be refused: ${got.status} ${JSON.stringify(got.body)}`);
  refusals.push(got);
  return got;
};

beforeAll(async () => {
  world = await teamWorld({ leads: 1 });
  admin = await turnOn(world);
  robin = await join(world, admin, { loginName: 'robin' });
  keep(PASSWORD, OTHER_PASSWORD, THIRD_PASSWORD, admin.secret, robin.secret, ...admin.codes, ...robin.codes);

  // Wrong tries of every kind, each with something secret in it.
  const stranger = new Browser(world);
  await refused(stranger.post('/api/team/sign-in', { loginName: OTHER_PASSWORD, password: 'robin' }));
  await refused(stranger.post('/api/team/sign-in', { loginName: 'robin', password: `${OTHER_PASSWORD}x` }));
  keep(`${OTHER_PASSWORD}x`);
  await stranger.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
  later(world);
  const nearly = appCode(robin.secret, world.clock.now, 9);
  await refused(stranger.post('/api/team/second-step', { code: nearly }));
  await refused(stranger.post('/api/team/second-step', { code: robin.codes[0]!.replace(/.$/, (last) => (last === 'A' ? 'B' : 'A')) }));
  const used = codeOf(world, robin);
  await stranger.post('/api/team/second-step', { code: used });
  const half = new Browser(world);
  await half.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
  await half.post('/api/team/second-step', { code: robin.codes[1] });

  // An invitation that is looked at, refused once and taken; a reset; a key; a new password; new codes.
  const invited = await addPerson(admin, { loginName: 'casey', lastName: 'Coldwater' });
  keep(invited.token);
  const casey = new Browser(world);
  await casey.post('/api/team/invitation/look', { token: invited.token });
  await refused(casey.post('/api/team/invitation', { token: invited.token, password: 'short' }));
  await refused(casey.post('/api/team/invitation', { token: `${invited.token.slice(0, 42)}!`, password: THIRD_PASSWORD }));
  await casey.post('/api/team/invitation', { token: invited.token, password: THIRD_PASSWORD });
  const set = await setUp(world, casey);
  keep(set.secret, ...set.codes);
  const reset = await admin.browser.post(`/team/people/${invited.id}/reset`, { what: 'password', ...proof(world, admin) });
  keep(tokenOf(reset.body.text));
  const key = (await robin.browser.post('/team/ai-keys', { label: 'Laptop', ...proof(world, robin) })).body.key as string;
  keep(key, key.slice(4));
  await refused(new Browser(world).get('/ai', { authorization: `Bearer ${key}x`, origin: undefined }));
  await new Browser(world).get('/ai', { authorization: `Bearer ${key}`, origin: undefined, 'x-ai-client': 'Made-up Client' });
  await refused(robin.browser.send('PUT', '/api/team/password', { old: `${OTHER_PASSWORD}y`, next: 'another harbor violin seventy' }));
  await robin.browser.send('PUT', '/api/team/password', { old: OTHER_PASSWORD, next: 'another harbor violin seventy' });
  keep('another harbor violin seventy', `${OTHER_PASSWORD}y`);
  const codes = (await admin.browser.post('/api/team/recovery-codes', { password: PASSWORD, code: codeOf(world, admin) })).body.codes as string[];
  keep(...codes);
  await refused(admin.browser.post('/team/office/off', { password: PASSWORD, code: '000000' }));
  for (const browser of [admin.browser, robin.browser, stranger, half, casey]) keep(...cookiesOf(browser));
  await signIn(world, admin, admin.browser);
  keep(...cookiesOf(admin.browser));

  for (const path of ['/team/people', '/team/sessions', '/team/ai-keys', '/team/ai-keys?all=1', '/team/log?limit=500', '/session', '/api/team/state', '/api/health', `/team/people/${robin.id}/sessions`, '/ai', '/notices']) lists.push(await admin.browser.get(path));
});
afterAll(() => world.close());

/** A secret as it is, and in the writings a careless program might keep it in. */
const writings = (secret: string): string[] => [secret, secret.replaceAll('-', ''), Buffer.from(secret).toString('base64').replace(/=+$/, ''), Buffer.from(secret).toString('hex'), encodeURIComponent(secret)];

describe('nothing that lets somebody in', () => {
  it('was gathered in vain: there are passwords, tokens, codes, secrets and a key to look for', () => {
    expect(secrets.size).toBeGreaterThan(50);
    expect(refusals.length).toBeGreaterThan(8);
    expect(lists.every((answer) => answer.status === 200)).toBe(true);
  });

  it('is in any table of the database', async () => {
    const { rows } = await world.core.db.query<{ name: string }>("SELECT table_name::text AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1");
    expect(rows.length).toBeGreaterThan(30);
    let text = '';
    for (const { name } of rows) text += JSON.stringify((await world.core.db.query(`SELECT * FROM "${name}"`)).rows);
    for (const secret of secrets) for (const written of writings(secret)) expect(text.includes(written), `${secret.slice(0, 6)}… as ${written.slice(0, 6)}…`).toBe(false);
    // What is kept instead: a slow hash of each password, a sealed secret, and plain hashes of long random values.
    const kept = (await world.core.db.query<{ password_hash: string; otp_secret: string; recovery_hashes: string[] }>('SELECT password_hash, otp_secret, recovery_hashes FROM team_people WHERE user_id = $1', [admin.id])).rows[0]!;
    expect(kept.password_hash).toMatch(/^\$scrypt\$ln=\d+,r=8,p=1\$/);
    expect(kept.otp_secret).not.toMatch(/^[A-Z2-7]{32}$/);
    expect(world.core.team.unseal(kept.otp_secret)).toBe(admin.secret);
    expect(kept.recovery_hashes.every((hash) => /^[0-9a-f]{64}$/.test(hash))).toBe(true);
  });

  it('is in what the program writes about its requests, which names nobody either', () => {
    const text = JSON.stringify(world.log);
    for (const secret of secrets) for (const written of writings(secret)) expect(text.includes(written), secret.slice(0, 6)).toBe(false);
    for (const name of ['robin', 'dana', 'casey', 'Ashdown', 'Birchwood', 'Example Office']) expect(text).not.toContain(name);
    expect(world.log.some((line) => line['route'] === '/api/team/sign-in' && line['status'] === 400)).toBe(true);
    for (const line of world.log) expect(Object.keys(line).every((key) => ['method', 'route', 'status', 'ms', 'ai', 'level', 'what', 'why', 'error', 'code', 'where', 'message'].includes(key)), JSON.stringify(line)).toBe(true);
  });

  it('comes back in an answer that refuses something', () => {
    for (const answer of refusals) {
      const text = answer.bytes.toString();
      for (const secret of secrets) expect(text.includes(secret), `${answer.status} ${text.slice(0, 60)}`).toBe(false);
      expect(Object.keys(answer.body).every((key) => ['message', 'error', 'waitSeconds'].includes(key)), text).toBe(true);
      expect(answer.headers['set-cookie'] === undefined || String(answer.headers['set-cookie']).includes('=;')).toBe(true);
    }
  });

  it('is shown a second time: lists and the history hold names, times and ids only', () => {
    for (const answer of lists) {
      const text = answer.bytes.toString();
      for (const secret of secrets) for (const written of writings(secret)) expect(text.includes(written), `${secret.slice(0, 6)}… in ${text.slice(0, 50)}`).toBe(false);
      for (const word of ['scrypt', 'otp_', 'password_hash', '"hash"']) expect(text.includes(word), `${word} in ${text.slice(0, 50)}`).toBe(false);
    }
  });

  it('may be kept by a browser or anything between: every answer of the program says so', async () => {
    const browser = new Browser(world);
    const answers = [
      await browser.get('/api/team/state'), await browser.post('/api/team/sign-in', { loginName: 'dana', password: PASSWORD }), await browser.post('/api/team/second-step', { code: codeOf(world, admin) }),
      await browser.get('/team/sessions'), await browser.post('/api/team/authenticator', {}), await browser.get('/session', { cookie: undefined }), await browser.get('/api/health'),
    ];
    for (const answer of answers) {
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.headers['x-content-type-options']).toBe('nosniff');
      expect(answer.headers['x-frame-options']).toBe('DENY');
    }
  });
});
