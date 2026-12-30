-- A schedule-triggered automation works through its records in batches, and each batch is a job of its own.
ALTER TABLE crm_flow_jobs DROP CONSTRAINT crm_flow_jobs_kind_check;
ALTER TABLE crm_flow_jobs ADD CONSTRAINT crm_flow_jobs_kind_check CHECK (kind IN ('path', 'wait', 'schedule'));
