-- The order of words in lists and reports: "Ärger" beside "apple", not behind "zulu". Kept under one name, so that every
-- list and every index says the same. A PostgreSQL without ICU sorts in the order of the database itself.
DO $$
DECLARE
  own text;
BEGIN
  CREATE COLLATION crm_text (provider = icu, locale = 'und');
EXCEPTION WHEN OTHERS THEN
  SELECT datcollate INTO own FROM pg_database WHERE datname = current_database();
  EXECUTE format('CREATE COLLATION crm_text (provider = libc, locale = %L)', own);
END
$$;

CREATE SEQUENCE crm_design_generation_seq;

-- One number per kind that changes with every change to a design of that kind, so a server can ask cheaply whether its
-- copies are current.
CREATE TABLE crm_design_state (
  kind text PRIMARY KEY,
  generation bigint NOT NULL
);

CREATE TABLE crm_designs (
  id text PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  label text NOT NULL,
  version integer NOT NULL,
  active_version integer,
  locked boolean NOT NULL DEFAULT false,
  lock_reason text,
  locked_parts jsonb NOT NULL DEFAULT '[]',
  owner_id text,
  created_at timestamptz NOT NULL,
  created_by text NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by text NOT NULL,
  deleted_at timestamptz,
  deleted_by text,
  -- The app a design was deleted with: it comes back, or is erased, together with that app.
  deleted_with text,
  -- The app an object had its tab in when that app was deleted and the object stayed. Kept after the app is erased.
  left_by text
);
CREATE UNIQUE INDEX crm_designs_name ON crm_designs (kind, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX crm_designs_bin ON crm_designs (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX crm_designs_deleted_with ON crm_designs (deleted_with) WHERE deleted_with IS NOT NULL;

CREATE TABLE crm_design_versions (
  design_id text NOT NULL REFERENCES crm_designs (id) ON DELETE CASCADE,
  version integer NOT NULL,
  label text NOT NULL,
  body jsonb NOT NULL,
  summary text NOT NULL,
  saved_at timestamptz NOT NULL,
  saved_by text NOT NULL,
  PRIMARY KEY (design_id, version)
);

-- The history feed. It outlives the design it is about, so it holds the kind and name itself.
CREATE TABLE crm_design_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  design_id text NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  label text NOT NULL,
  action text NOT NULL,
  version integer,
  summary text NOT NULL,
  changes jsonb NOT NULL DEFAULT '[]',
  at timestamptz NOT NULL,
  by_id text NOT NULL,
  source text NOT NULL,
  -- 'AI' when the person's AI program made the change for them.
  through text,
  owner_id text
);
CREATE INDEX crm_design_events_design ON crm_design_events (design_id, id DESC);

-- What each design mentions, from its newest and its active version.
CREATE TABLE crm_design_refs (
  design_id text NOT NULL REFERENCES crm_designs (id) ON DELETE CASCADE,
  target_kind text NOT NULL,
  object text,
  path text NOT NULL,
  leaf text NOT NULL,
  place text NOT NULL
);
CREATE INDEX crm_design_refs_design ON crm_design_refs (design_id);
CREATE INDEX crm_design_refs_leaf ON crm_design_refs (target_kind, leaf);

-- Search inside text needs pg_trgm to be fast. A server where it cannot be added still works, only slower.
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm is not available: %', SQLERRM;
END $$;

CREATE TABLE crm_field_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  object text NOT NULL,
  record_id text NOT NULL,
  field text NOT NULL,
  old_value text,
  new_value text,
  at timestamptz NOT NULL,
  by_id text NOT NULL,
  source text NOT NULL,
  -- 'AI' when the person's AI program made the change for them.
  through text
);
CREATE INDEX crm_field_history_record ON crm_field_history (record_id, id DESC);

-- Lookups that were emptied because the record they pointed at went to the recycle bin; undelete fills them again.
CREATE TABLE crm_cleared_lookups (
  deletion_id text NOT NULL,
  object text NOT NULL,
  record_id text NOT NULL,
  field text NOT NULL,
  old_value text NOT NULL
);
CREATE INDEX crm_cleared_lookups_deletion ON crm_cleared_lookups (deletion_id);
