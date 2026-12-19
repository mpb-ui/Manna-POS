-- Run through an existing authorized read-only connection. Returns sizes and versions only.
\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;
SET LOCAL lock_timeout = '250ms';
SET LOCAL statement_timeout = '1500ms';
SET LOCAL idle_in_transaction_session_timeout = '10s';
SELECT statement_timestamp() AS observed_at,
  current_setting('server_version') AS server_version,
  pg_database_size(current_database()) AS database_bytes;
SELECT c.relname AS relation_name,pg_relation_size(c.oid) AS relation_bytes,
  pg_indexes_size(c.oid) AS index_bytes,pg_total_relation_size(c.oid) AS total_bytes
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname IN (
  'app_state','app_state_backups','pos_daily_backups','manna_runtime_layout','manna_runtime_records',
  'app_data_revisions','pos_product_barcodes','pos_security_events','notification_push_outbox'
) ORDER BY relation_name;
COMMIT;
