-- Preço "de" opcional para promoções: aparece riscado ao lado do preço de venda.
alter table public.products
  add column if not exists compare_at_price integer;
alter table public.products
  drop constraint if exists products_compare_at_price_check,
  add constraint products_compare_at_price_check
  check (compare_at_price is null or (compare_at_price > price and compare_at_price <= 99999999));
