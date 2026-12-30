-- The last result of each dashboard, for each way of looking at it: "As of today at 9:41 AM".
CREATE TABLE crm_dashboard_results (
  key text PRIMARY KEY,
  dashboard text NOT NULL,
  version int NOT NULL,
  result jsonb NOT NULL,
  as_of timestamptz NOT NULL
);
CREATE INDEX crm_dashboard_results_as_of ON crm_dashboard_results (as_of);
