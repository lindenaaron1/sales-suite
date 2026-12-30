-- ================================================================ the team: who signs in (part "sign-in")

-- One row: how this program runs. `solo`: one person, no sign-in. `office` and `server`: everybody signs in.
CREATE TABLE team_state (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  mode text NOT NULL DEFAULT 'solo' CHECK (mode IN ('solo', 'office', 'server')),
  team text,
  -- Random, made when team mode is first turned on.
  team_id text,
  since timestamptz,
  -- The User record of the one person in `solo`.
  owner_id text
);
INSERT INTO team_state DEFAULT VALUES;

-- What an admin chooses for the whole team: after how many minutes without a click a person is signed out, the time zone, the currency.
CREATE TABLE team_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

-- One row for each person of the team, beside their User record.
CREATE TABLE team_people (
  user_id text PRIMARY KEY,
  -- Trimmed and in lower case, as `loginNameOf` writes it.
  login_name text NOT NULL UNIQUE,
  role_id text NOT NULL,
  manager_id text,
  -- The names of the apps they can open. Null: every one.
  apps text[],
  state text NOT NULL DEFAULT 'invited' CHECK (state IN ('invited', 'active', 'off')),
  -- `$scrypt$ln=17,r=8,p=1$<salt>$<hash>`. Null: no password opens this sign-in.
  password_hash text,
  password_at timestamptz,
  -- The secret of the authenticator app, encrypted with the key of the encrypted fields.
  otp_secret text,
  -- The step of the last code that was accepted: each code counts once.
  otp_last_step bigint,
  -- A new secret that counts from its first right code.
  otp_pending text,
  otp_pending_at timestamptz,
  -- SHA-256 of each recovery code that is still good.
  recovery_hashes text[] NOT NULL DEFAULT '{}',
  -- Until then the password alone leads to setting up the authenticator, for somebody who has never had one.
  set_up_until timestamptz,
  -- Wrong tries in a row from devices the program doesn't know.
  wrong_tries integer NOT NULL DEFAULT 0,
  -- When somebody had the right password and no right code, until the person has been told.
  tries_told_at timestamptz,
  last_seen_at timestamptz,
  added_at timestamptz NOT NULL
);
CREATE INDEX team_people_manager ON team_people (manager_id);

-- Who is signed in. Only the SHA-256 of the cookie's value is kept. A backup takes this table without its rows.
CREATE TABLE team_sessions (
  hash text PRIMARY KEY,
  -- What the list of sessions shows and ends: never the token or its hash.
  id text NOT NULL UNIQUE,
  user_id text NOT NULL,
  -- `second-step`: the password was right. `set-up`: the authenticator has to be set up. `in`: signed in.
  step text NOT NULL CHECK (step IN ('second-step', 'set-up', 'in')),
  device text NOT NULL,
  address text NOT NULL,
  started timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  -- The last request that a person made, not a page by itself.
  last_click timestamptz NOT NULL,
  ends timestamptz NOT NULL
);
CREATE INDEX team_sessions_user ON team_sessions (user_id);

-- Invitations, resets and the code for the first admin of a server. Only the SHA-256 of the token is kept. Without rows in a backup.
CREATE TABLE team_invitations (
  hash text PRIMARY KEY,
  -- Null: the code for the first admin.
  user_id text,
  what text NOT NULL CHECK (what IN ('join', 'password', 'authenticator', 'claim')),
  made_at timestamptz NOT NULL,
  expires timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX team_invitations_user ON team_invitations (user_id);

-- Wrong tries and the waits that follow. The key is a keyed hash of a name, a device, an address or a person, so nothing typed can be read here. Without rows in a backup.
CREATE TABLE team_tries (
  key text PRIMARY KEY,
  count integer NOT NULL,
  last_at timestamptz NOT NULL,
  wait_until timestamptz
);
CREATE INDEX team_tries_oldest ON team_tries (last_at);

-- The keys of AI programs. Only the SHA-256 is kept. Without rows in a backup.
CREATE TABLE team_ai_keys (
  hash text PRIMARY KEY,
  id text NOT NULL UNIQUE,
  user_id text NOT NULL,
  label text NOT NULL,
  made_at timestamptz NOT NULL,
  last_at timestamptz,
  last_client text
);
CREATE INDEX team_ai_keys_user ON team_ai_keys (user_id);

-- What each person's AI program may do, and its plan. In `solo` the one row of crm_ai counts.
CREATE TABLE team_ai (
  user_id text PRIMARY KEY,
  mode text NOT NULL DEFAULT 'build' CHECK (mode IN ('off', 'build', 'records')),
  last_client text,
  last_at timestamptz,
  plan text NOT NULL DEFAULT ''
);

-- Who did what to the team and when. Lines are only added.
CREATE TABLE team_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL,
  -- The id of the person's User record. Null: nobody known, or the server itself.
  who text,
  through text CHECK (through IN ('AI')),
  what text NOT NULL,
  text text NOT NULL,
  address text
);
CREATE INDEX team_log_newest ON team_log (at DESC, id DESC);
CREATE INDEX team_log_who ON team_log (who, id DESC);

-- What each role may do. `rights` holds { objects: { <object in lower case>: { see, create, edit, delete, import, export } },
-- others: the same six for every object that is not named, program: { builder, reports, transfer } }.
CREATE TABLE team_roles (
  id text PRIMARY KEY,
  label text NOT NULL,
  description text NOT NULL,
  -- Every right, now and for whatever is added later. Held by one role, which nobody changes.
  admin boolean NOT NULL DEFAULT false,
  rights jsonb NOT NULL,
  place integer NOT NULL
);

INSERT INTO team_roles (id, label, description, admin, rights, place) VALUES
  ('admin', 'Admin', 'Sees and does everything, and sets up the team.', true,
   '{"objects": {}, "others": {"see": true, "create": true, "edit": true, "delete": true, "import": true, "export": true}, "program": {"builder": true, "reports": true, "transfer": true}}', 1),
  ('manager', 'Manager', 'Works with their own records and those of their team, gives records to others, imports and exports.', false,
   '{"objects": {}, "others": {"see": true, "create": true, "edit": true, "delete": true, "import": true, "export": true}, "program": {"builder": false, "reports": true, "transfer": true}}', 2),
  ('rep', 'Rep', 'Works with their own records.', false,
   '{"objects": {}, "others": {"see": true, "create": true, "edit": true, "delete": true, "import": false, "export": false}, "program": {"builder": false, "reports": true, "transfer": false}}', 3);

-- Who sees whose records of an object, on top of what the role allows. An object without a row is private.
CREATE TABLE team_sharing (
  -- In lower case.
  object text PRIMARY KEY,
  sharing text NOT NULL CHECK (sharing IN ('private', 'read', 'edit'))
);

INSERT INTO team_sharing (object, sharing) VALUES ('account', 'read'), ('contact', 'read');

-- Giving records out in turn, for each object: who is in the list, in what order, and who got the last one.
CREATE TABLE team_turns (
  -- In lower case.
  object text PRIMARY KEY,
  -- User ids, in the order of their turns.
  people jsonb NOT NULL DEFAULT '[]',
  -- New records without a chosen owner go to the next one by themselves.
  new_ones boolean NOT NULL DEFAULT false,
  -- The person who had the last turn; the next one is the first after them who can still take one.
  last_id text
);
