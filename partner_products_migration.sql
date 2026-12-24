-- Partner (dropship) products: shown and sold on Robo9 only. They live in their own table, so
-- RoboElectrixx, its sitemap and Google feed, and the Stock Book sync never see them.
-- Robo9 reads the two views at the end, which join our own products with the partner's.

create table if not exists public.partner_categories (
  id bigint primary key check (id > 1000),        -- never clashes with public.categories
  name text not null,
  slug text not null unique,
  parent_id bigint,
  sort_order integer not null default 0
);
insert into public.partner_categories (id, name, slug, parent_id, sort_order) values
  (1001, 'Drone Parts', 'drone-parts', null, 100),
  (1002, 'Drone Motors', 'drone-motors', 1001, 1),
  (1003, 'ESC (Speed Controllers)', 'drone-esc', 1001, 2),
  (1004, 'Propellers', 'drone-propellers', 1001, 3),
  (1005, 'Frames & Mounts', 'drone-frames-mounts', 1001, 4),
  (1006, 'Drone Power & Accessories', 'drone-power-accessories', 1001, 5)
on conflict (id) do nothing;

create table if not exists public.partner_products (
  id bigint generated always as identity (start with 1000001) primary key, -- never clashes with products.id in a cart
  sku text not null unique,                       -- the partner's own SKU, e.g. AI0193
  supplier_url text,
  name text not null,
  slug text not null unique,
  category_id bigint not null,
  brand text,
  selling_price numeric not null check (selling_price > 0), -- the partner's listed price, GST included
  gst_rate numeric not null default 18 check (gst_rate in (0, 5, 12, 18, 28)),
  hsn_code text,
  stock integer not null default 0 check (stock >= 0),
  weight_grams integer,
  image_url text,
  short_description text,
  specifications text,
  datasheet_url text,
  active boolean not null default true,           -- staff switch in /admin/partner
  checked_at timestamptz not null default now(),  -- last time the partner's site confirmed price and stock
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.partner_sync_log (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  ok boolean not null,
  changed integer,
  details jsonb,
  error text
);

alter table public.partner_categories enable row level security;
alter table public.partner_products enable row level security;
alter table public.partner_sync_log enable row level security;
drop policy if exists "public read partner categories" on public.partner_categories;
create policy "public read partner categories" on public.partner_categories for select using (true);
drop policy if exists "public read active partner products" on public.partner_products;
create policy "public read active partner products" on public.partner_products for select using (active);

revoke all on public.partner_categories, public.partner_products, public.partner_sync_log from anon, authenticated;
grant select on public.partner_categories to anon, authenticated;
-- Everything except supplier_url.
grant select (id, sku, name, slug, category_id, brand, selling_price, gst_rate, hsn_code, stock, weight_grams, image_url,
  short_description, specifications, datasheet_url, active, checked_at, created_at, updated_at)
  on public.partner_products to anon, authenticated;
grant all on public.partner_categories, public.partner_products, public.partner_sync_log to service_role;

-- Not checked for 48 hours = treated as out of stock, so a broken update never sells old stock.
create or replace view public.store_products with (security_invoker = true) as
  select id, sku, name, slug, category_id, brand, mrp, selling_price, gst_rate, hsn_code, stock, weight_grams, image_url,
         short_description, specifications, datasheet_url, active, created_at, updated_at, false as partner
    from public.products
  union all
  select id, sku, name, slug, category_id, brand, selling_price, selling_price, gst_rate, hsn_code,
         case when checked_at > now() - interval '48 hours' then stock else 0 end, weight_grams, image_url,
         short_description, specifications, datasheet_url, active, created_at, updated_at, true
    from public.partner_products
   where active;

create or replace view public.store_categories with (security_invoker = true) as
  select id, name, slug, parent_id, sort_order from public.categories
  union all
  select id, name, slug, parent_id, sort_order from public.partner_categories;

revoke all on public.store_products, public.store_categories from anon, authenticated;
grant select on public.store_products, public.store_categories to anon, authenticated, service_role;

-- Orders: a partner item has product_id null and partner_product_id set.
alter table public.order_items add column if not exists partner_product_id bigint references public.partner_products(id) on delete set null;

create or replace function public.deduct_order_stock(p_order_id bigint)
 returns boolean language plpgsql security definer set search_path to 'public'
as $function$
declare
  it record;
  already boolean;
begin
  select stock_deducted into already from orders where id = p_order_id for update;
  if already is null or already then return false; end if;

  for it in select product_id, partner_product_id, quantity from order_items where order_id = p_order_id loop
    if it.partner_product_id is not null then
      -- The partner confirms stock when we pass the order on, so this never blocks a paid order.
      update partner_products set stock = greatest(0, stock - it.quantity), updated_at = now() where id = it.partner_product_id;
      continue;
    end if;
    update products set stock = stock - it.quantity, updated_at = now()
     where id = it.product_id and stock >= it.quantity;
    if not found then
      raise exception 'Insufficient stock for product %', it.product_id;
    end if;
  end loop;

  update orders set stock_deducted = true, updated_at = now() where id = p_order_id;
  return true;
end $function$;

-- Reads price and stock of the listed SKUs from the partner's public product list, 50 per request.
-- An answer that is an error, or misses more than half of the SKUs, changes nothing in that group.
create or replace function public.sync_partner_products()
 returns integer language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
declare
  grp record; r extensions.http_response; data jsonb; n integer; total integer := 0; got integer; notes jsonb := '[]';
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '30');
  for grp in
    select array_agg(sku order by sku) skus from (select sku, (row_number() over (order by sku) - 1) / 50 g from partner_products) s group by g order by g
  loop
    begin
      r := extensions.http(('GET',
        'https://zbotic.in/wp-json/wc/store/v1/products?per_page=100&sku=' || array_to_string(grp.skus, ','),
        array[extensions.http_header('User-Agent', 'stock-sync/1.0')], null, null)::extensions.http_request);
      if r.status <> 200 then raise exception 'HTTP %: %', r.status, left(r.content, 200); end if;
      data := r.content::jsonb;
      select count(distinct x->>'sku') into got from jsonb_array_elements(data) x where x->>'sku' = any (grp.skus);
      if got * 2 < cardinality(grp.skus) then raise exception 'only % of % SKUs came back', got, cardinality(grp.skus); end if;

      with src as (
        select distinct on (x->>'sku') x->>'sku' sku,
               round((x->'prices'->>'price')::numeric / 100, 2) price,
               case when (x->>'is_in_stock')::boolean and (x->>'is_purchasable')::boolean and x->>'type' = 'simple'
                      and not coalesce((x->>'is_on_backorder')::boolean, false)
                    then least(greatest(coalesce((x->'add_to_cart'->>'maximum')::int, 1), 0), 20) else 0 end stock
          from jsonb_array_elements(data) x order by x->>'sku'
      ), want as (
        select p.id, coalesce(nullif(s.price, 0), p.selling_price) price,
               case when s.price > 0 then s.stock else 0 end stock   -- gone from their site = out of stock
          from partner_products p left join src s using (sku) where p.sku = any (grp.skus)
      ), upd as (
        update partner_products p
           set selling_price = w.price, stock = w.stock, checked_at = now(),
               updated_at = case when p.selling_price <> w.price or p.stock <> w.stock then now() else p.updated_at end
          from want w, partner_products old
         where p.id = w.id and old.id = p.id
        returning old.selling_price <> w.price or old.stock <> w.stock as changed
      )
      select count(*) filter (where changed) into n from upd;
      total := total + n;
    exception when others then
      notes := notes || to_jsonb(sqlerrm);
    end;
  end loop;
  insert into partner_sync_log (ok, changed, error)
    values (notes = '[]', total, case when notes = '[]' then null else notes::text end);
  return case when notes = '[]' then total else -1 end;
end $function$;
revoke all on function public.sync_partner_products() from public, anon, authenticated;
grant execute on function public.sync_partner_products() to service_role;

-- Twice a day, 06:10 and 18:10 India time.
select cron.schedule('partner-sync', '40 0,12 * * *', 'select public.sync_partner_products()');
