-- Shared Supabase database (both shops). Run once, BEFORE deploying the automatic shipment status.
alter table public.shipments
  add column if not exists courier_status text,             -- what Shiprocket last said, e.g. "In Transit"
  add column if not exists status_checked_at timestamptz;
-- The shared Shiprocket login is kept in job_keys (server only) under the name 'shiprocket'.
