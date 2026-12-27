-- Set only on lines sold at the bulk price (src/lib/bulk.js): the normal price of one piece.
-- unit_price is what the customer paid. Run this before the code that writes it goes live.
alter table public.order_items add column if not exists list_price numeric;
