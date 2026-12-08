-- Groundwork team workspace: run once in Supabase → SQL Editor → New query → Run.
-- One table holds saved parcels ('saved'), site plans ('plan'), and library layers ('layer').
create table if not exists public.gw_items (
  kind text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (kind, id)
);

-- Row level security on, with no policies: the public (anon) key can't read or write anything.
-- Only Groundwork's server function, using the service_role key, can.
alter table public.gw_items enable row level security;
