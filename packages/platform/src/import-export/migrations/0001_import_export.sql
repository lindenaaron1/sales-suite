CREATE TABLE crm_imports (
  id text PRIMARY KEY,
  status text NOT NULL,
  file_name text NOT NULL,
  -- Null once the file is no longer kept.
  file_key text,
  source jsonb NOT NULL,
  columns jsonb NOT NULL,
  row_count int NOT NULL,
  object text,
  plan jsonb,
  -- Rows worked through in the step that runs now, and the number of the last one in the file.
  done int NOT NULL DEFAULT 0,
  last_row int NOT NULL DEFAULT 0,
  counts jsonb,
  preview jsonb,
  undo_counts jsonb,
  backup jsonb,
  backed_up boolean NOT NULL DEFAULT false,
  cancel_requested boolean NOT NULL DEFAULT false,
  cancelled boolean NOT NULL DEFAULT false,
  message text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  -- Who asked for the step that runs now: it goes on in that person's name after a restart.
  run_by text,
  -- Who started the import itself; run_by changes when somebody undoes it.
  started_by text,
  started_at timestamptz,
  -- A preview is good for a day: after that the records may be quite different from what it showed.
  previewed_at timestamptz,
  -- Grows with every import that started to change records: only the newest of an object can be undone.
  run_number bigint,
  finished_at timestamptz,
  -- The server working on it, and until when others leave it alone.
  lease text,
  lease_until timestamptz
);
CREATE INDEX crm_imports_created ON crm_imports (created_at DESC);
CREATE INDEX crm_imports_object ON crm_imports (object, run_number DESC) WHERE run_number IS NOT NULL;
CREATE SEQUENCE crm_import_runs;

CREATE TABLE crm_import_rows (
  import_id text NOT NULL REFERENCES crm_imports (id) ON DELETE CASCADE,
  row_no int NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('created', 'updated', 'unchanged', 'failed')),
  record_id text,
  message text,
  -- What the changed fields held before, and the record's SystemModstamp right after the import.
  before jsonb,
  stamp timestamptz,
  -- The Campaign Member the import added for the record.
  member_id text,
  undone text CHECK (undone IN ('restored', 'removed', 'kept', 'failed')),
  undo_message text,
  PRIMARY KEY (import_id, row_no)
);
CREATE INDEX crm_import_rows_failed ON crm_import_rows (import_id, row_no) WHERE outcome = 'failed' OR undone IN ('kept', 'failed');

CREATE TABLE crm_import_maps (
  id text PRIMARY KEY,
  object text NOT NULL,
  name text NOT NULL,
  mapping jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX crm_import_maps_name ON crm_import_maps (object, lower(name));

-- One line for every export, kept after its file is gone.
CREATE TABLE crm_exports (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('data', 'full')),
  status text NOT NULL,
  name text NOT NULL,
  format text NOT NULL,
  request jsonb,
  file_key text,
  row_count int,
  bytes bigint,
  message text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  finished_at timestamptz,
  expires_at timestamptz,
  lease text,
  lease_until timestamptz
);
CREATE INDEX crm_exports_created ON crm_exports (created_at DESC);
