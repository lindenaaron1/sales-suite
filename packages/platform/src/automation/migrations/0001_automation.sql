-- Screen automations that wait for a person's next click.
CREATE TABLE crm_flow_sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  flow text NOT NULL,
  version int NOT NULL,
  step int NOT NULL,
  state jsonb NOT NULL,
  at timestamptz NOT NULL
);
CREATE INDEX crm_flow_sessions_at ON crm_flow_sessions (at);

-- Scheduled paths, and automations that wait for a time.
CREATE TABLE crm_flow_jobs (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('path', 'wait')),
  flow text NOT NULL,
  path text NOT NULL,
  object text,
  record_id text,
  user_id text NOT NULL,
  run_at timestamptz NOT NULL,
  state jsonb,
  -- How often it could not be run at all. One that is set aside stays here and is not tried again.
  failures int NOT NULL DEFAULT 0,
  set_aside boolean NOT NULL DEFAULT false,
  -- Whether the save that set it off belonged to an import or its undo: then it writes no e-mail later either.
  caused_by text CHECK (caused_by IN ('import', 'undo'))
);
CREATE INDEX crm_flow_jobs_due ON crm_flow_jobs (run_at);
CREATE UNIQUE INDEX crm_flow_jobs_path ON crm_flow_jobs (flow, path, record_id) WHERE kind = 'path';

CREATE TABLE crm_flow_schedules (
  flow text PRIMARY KEY,
  last_run timestamptz NOT NULL,
  failures int NOT NULL DEFAULT 0
);

CREATE TABLE crm_flow_failures (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL,
  flow text NOT NULL,
  flow_label text NOT NULL,
  version int NOT NULL,
  element text,
  element_label text,
  message text NOT NULL,
  user_id text NOT NULL,
  record_id text,
  source text NOT NULL,
  kind text NOT NULL
);
CREATE INDEX crm_flow_failures_flow ON crm_flow_failures (flow, id DESC);
