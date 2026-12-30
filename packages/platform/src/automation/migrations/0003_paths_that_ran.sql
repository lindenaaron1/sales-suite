-- The date for which a path around a date ran for a record: later changes of the record don't run it again.
CREATE TABLE crm_flow_paths_run (
  flow text NOT NULL,
  path text NOT NULL,
  record_id text NOT NULL,
  -- The value of the date field, as the record held it.
  date text NOT NULL,
  -- From then on the date is over, and the path is left out for that reason.
  over_at timestamptz NOT NULL,
  PRIMARY KEY (flow, path, record_id)
);
CREATE INDEX crm_flow_paths_run_over ON crm_flow_paths_run (over_at);
