-- One row per order booked through Shiprocket. Only the server (service role) can read or write it.
create table if not exists public.shipments (
  order_id bigint primary key references public.orders(id) on delete cascade,
  sr_order_id bigint,
  sr_shipment_id bigint,
  awb text,
  courier text,
  label_url text,
  pickup_requested boolean not null default false,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.shipments enable row level security;
