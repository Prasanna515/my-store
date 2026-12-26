-- Shared Supabase database (both shops). GST invoice numbers for orders.
-- Both shops bill under one GSTIN, so they share one running series per financial year: VGP/26-27/0001.
alter table public.orders
  add column if not exists invoice_number text,
  add column if not exists invoice_date timestamptz,
  add column if not exists invoice_email_at timestamptz; -- last time "email my invoice" was used, to stop repeats
create unique index if not exists orders_invoice_number_key on public.orders (invoice_number);

create table if not exists public.invoice_counters (
  financial_year text primary key,
  last_number integer not null
);
alter table public.invoice_counters enable row level security; -- no policies: server only
revoke all on public.invoice_counters from anon, authenticated;

-- Gives the order its invoice number once and returns the same one after that.
-- Returns null for an order that cannot be invoiced (not paid, cancelled, returned).
-- The number is taken in the same transaction that saves it, so the series has no gaps or repeats.
create or replace function public.issue_invoice(p_order_id bigint)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o orders%rowtype;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  y integer := extract(year from today)::integer - case when extract(month from today) < 4 then 1 else 0 end;
  fy text := lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0');
  n integer;
  num text;
begin
  select * into o from orders where id = p_order_id for update;
  if not found then return null; end if;
  if o.invoice_number is not null then return o.invoice_number; end if;
  if o.order_status in ('cancelled', 'returned') then return null; end if;
  if not (o.payment_status in ('paid', 'cod_collected')
          or (o.payment_status = 'cod_due' and o.order_status in ('shipped', 'delivered'))) then
    return null;
  end if;

  insert into invoice_counters as c (financial_year, last_number) values (fy, 1)
  on conflict (financial_year) do update set last_number = c.last_number + 1
  returning last_number into n;
  num := 'VGP/' || fy || '/' || lpad(n::text, greatest(4, length(n::text)), '0');
  update orders set invoice_number = num, invoice_date = now() where id = p_order_id;
  return num;
end $function$;
revoke all on function public.issue_invoice(bigint) from public, anon, authenticated;
grant execute on function public.issue_invoice(bigint) to service_role;
