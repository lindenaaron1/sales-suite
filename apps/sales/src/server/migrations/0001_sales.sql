CREATE TABLE crm_recent (
  user_id text NOT NULL,
  object text NOT NULL,
  record_id text NOT NULL,
  at timestamptz NOT NULL,
  PRIMARY KEY (user_id, record_id)
);
CREATE INDEX crm_recent_newest ON crm_recent (user_id, at DESC);

-- When the person last opened a report or a dashboard.
CREATE TABLE crm_design_views (
  user_id text NOT NULL,
  design_id text NOT NULL,
  at timestamptz NOT NULL,
  PRIMARY KEY (user_id, design_id)
);

CREATE TABLE crm_list_prefs (
  user_id text NOT NULL,
  object text NOT NULL,
  pinned text,
  recent text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, object)
);

CREATE TABLE crm_favorites (
  user_id text PRIMARY KEY,
  items jsonb NOT NULL
);

-- The records the person marked as important.
CREATE TABLE crm_important (
  user_id text NOT NULL,
  record_id text NOT NULL,
  PRIMARY KEY (user_id, record_id)
);

CREATE TABLE crm_feed_likes (
  item_id text NOT NULL,
  user_id text NOT NULL,
  at timestamptz NOT NULL,
  PRIMARY KEY (item_id, user_id)
);
CREATE TABLE crm_feed_polls (
  item_id text NOT NULL,
  choice integer NOT NULL,
  label text NOT NULL,
  PRIMARY KEY (item_id, choice)
);
CREATE TABLE crm_feed_votes (
  item_id text NOT NULL,
  user_id text NOT NULL,
  choice integer NOT NULL,
  PRIMARY KEY (item_id, user_id)
);

-- Pieces of a file that is too large for one request. They go when the last one arrives, or after a day.
CREATE TABLE crm_upload_parts (
  user_id text NOT NULL,
  upload_id text NOT NULL,
  part integer NOT NULL,
  bytes bytea NOT NULL,
  at timestamptz NOT NULL,
  PRIMARY KEY (user_id, upload_id, part)
);

CREATE TABLE crm_job_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job text NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  ok boolean,
  counts jsonb NOT NULL DEFAULT '{}',
  error text
);
CREATE INDEX crm_job_runs_newest ON crm_job_runs (job, id DESC);

-- Subscribe on a report or a dashboard: when its numbers are worked out for the person.
CREATE TABLE crm_subscriptions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  design_id text NOT NULL REFERENCES crm_designs (id) ON DELETE CASCADE,
  frequency text NOT NULL,
  weekdays jsonb NOT NULL,
  month_day integer NOT NULL,
  hour integer NOT NULL,
  email boolean NOT NULL,
  next_at timestamptz NOT NULL,
  tries integer NOT NULL DEFAULT 0,
  last_at timestamptz,
  last_outcome text,
  UNIQUE (user_id, design_id)
);
CREATE INDEX crm_subscriptions_due ON crm_subscriptions (next_at);

-- The records of a note that is on several. One record alone is the note's own ParentId, which the note goes to the
-- recycle bin with; a note on several records stays when one of them goes.
CREATE TABLE crm_note_records (
  note_id text COLLATE "C" NOT NULL,
  record_id text COLLATE "C" NOT NULL,
  PRIMARY KEY (note_id, record_id)
);
CREATE INDEX crm_note_records_record ON crm_note_records (record_id);

-- What a note said after each stretch of writing.
CREATE TABLE crm_note_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  note_id text COLLATE "C" NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  user_id text NOT NULL,
  started_at timestamptz NOT NULL,
  at timestamptz NOT NULL,
  -- Finished: the next change starts another version, however soon it comes.
  closed boolean NOT NULL DEFAULT false
);
CREATE INDEX crm_note_versions_note ON crm_note_versions (note_id, id DESC);

-- The bytes are with the other files, under files/<id>.
CREATE TABLE crm_note_pictures (
  id uuid PRIMARY KEY,
  note_id text COLLATE "C" NOT NULL,
  content_type text NOT NULL,
  name text NOT NULL,
  size integer NOT NULL,
  user_id text NOT NULL,
  at timestamptz NOT NULL
);

-- Calendars that are switched off on the Calendar tab.
CREATE TABLE crm_calendar_settings (
  user_id text PRIMARY KEY,
  hidden text[] NOT NULL DEFAULT '{}'
);

-- Calendars made from the dates of an object.
CREATE TABLE crm_calendars (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  name text NOT NULL,
  object text NOT NULL,
  start_field text NOT NULL,
  end_field text,
  list_name text,
  name_field text NOT NULL,
  color text NOT NULL
);
CREATE INDEX crm_calendars_user ON crm_calendars (user_id, id);

-- How the person set up the screens: density, the tabs in the bar, a list's column widths, sort, charts and board.
CREATE TABLE crm_own_settings (
  user_id text NOT NULL,
  key text NOT NULL,
  value jsonb NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- What the bell shows. `href` is an address of this program.
CREATE TABLE crm_notices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  title text NOT NULL,
  text text NOT NULL,
  href text,
  at timestamptz NOT NULL,
  read boolean NOT NULL DEFAULT false
);
CREATE INDEX crm_notices_newest ON crm_notices (user_id, id DESC);
-- Two open tabs may bring up the same reminder at the same moment.
CREATE UNIQUE INDEX crm_notices_reminder ON crm_notices (user_id, href, at) WHERE title = 'Reminder';

-- E-mails that were only written down: this program sends none.
CREATE TABLE crm_not_sent (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL,
  user_id text NOT NULL,
  origin text NOT NULL CHECK (origin IN ('window', 'automation', 'subscription')),
  -- The label of the automation, the report or the dashboard.
  source text,
  record_id text,
  to_addresses text[] NOT NULL,
  cc_addresses text[] NOT NULL DEFAULT '{}',
  bcc_addresses text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL,
  text text NOT NULL,
  html text,
  attachments text[] NOT NULL DEFAULT '{}',
  -- Made by the Email window, so that a second click writes no second e-mail down.
  key text UNIQUE
);
CREATE INDEX crm_not_sent_newest ON crm_not_sent (id DESC);

-- What the person's AI program may do, when it last asked for something, and the plan it keeps.
CREATE TABLE crm_ai (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  mode text NOT NULL DEFAULT 'build' CHECK (mode IN ('off', 'build', 'records')),
  last_client text,
  last_at timestamptz,
  plan text NOT NULL DEFAULT ''
);
INSERT INTO crm_ai DEFAULT VALUES;

-- The one made-up record of a new installation. The row stays when the record is deleted, so it is never made again.
CREATE TABLE crm_sample (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  record_id text NOT NULL
);
