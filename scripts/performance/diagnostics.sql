-- For psql on an authorized private connection. Read only, no record contents.
-- Run the physical-size block first. Run the logical-size block off-peak on a
-- replica or in staging if the document is large. A timeout aborts the block.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '2500ms';
SET LOCAL lock_timeout = '250ms';
SELECT current_setting('server_version') AS postgres_version,
       pg_database_size(current_database()) AS database_bytes,
       pg_total_relation_size(c.oid) AS app_state_total_bytes,
       pg_table_size(c.oid) AS table_and_toast_bytes,
       pg_indexes_size(c.oid) AS app_state_index_bytes,
       pg_total_relation_size(c.reltoastrelid) AS toast_with_index_bytes
FROM pg_class c
WHERE c.oid = 'public.app_state'::regclass;

SELECT pg_column_size(data) AS stored_jsonb_bytes
FROM public.app_state
WHERE id = 'main';

SELECT state, wait_event_type, count(*) AS sessions
FROM pg_stat_activity
WHERE datname = current_database() AND pid <> pg_backend_pid()
GROUP BY state, wait_event_type;
COMMIT;

BEGIN READ ONLY;
SET LOCAL statement_timeout = '2500ms';
SET LOCAL lock_timeout = '250ms';
SELECT octet_length(data::text) AS logical_json_bytes
FROM public.app_state
WHERE id = 'main';

SELECT key AS section,
       CASE WHEN jsonb_typeof(value) = 'array' THEN jsonb_array_length(value) END AS entries,
       octet_length(value::text) AS logical_json_bytes
FROM public.app_state
CROSS JOIN LATERAL jsonb_each(data)
WHERE id = 'main'
  AND key IN ('orders', 'products', 'materials', 'inventory', 'customers',
              'stockMovements', 'cashReceipts', 'depositLedger', 'goodsReturns',
              'activities', 'auditLogs', 'finishings', 'catalogOptions')
ORDER BY logical_json_bytes DESC;
COMMIT;
