-- Fix v56: replace the partial unique index with a plain one so
-- ON CONFLICT ("nexus_id") works via PostgREST upsert. PostgreSQL
-- treats NULLs as distinct in a plain unique index, so legacy rows
-- with nexus_id = NULL stay allowed.
drop index if exists public.wallflower_work_orders_nexus_id_key;
create unique index wallflower_work_orders_nexus_id_key
  on public.wallflower_work_orders (nexus_id);

-- Clear the orphan dedup row from the failed first delivery so
-- Nexus's retry of the same event_id actually re-processes.
delete from public.processed_events
  where event_id = 'cb1b41f7-e14d-4530-b142-3457342eb9fc';
