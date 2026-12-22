-- =====================================================================
-- Справочник проектов 3.6.4 — марка с лишней точкой («BU69.29-O.L.S.-84A» = BU69.29-O.L.S-84A)
-- Запускать после «3.6.1 Ускорение главной.sql». Можно запускать повторно. Данные не меняет:
-- только ключ марки для полосок сверки на карточках считается так же, как на сайте.
-- =====================================================================
create or replace function public.blk_core(nm text) returns text
language plpgsql immutable set search_path = '' as $$
declare s text; m text[]; w text;
begin
  s := upper(regexp_replace(translate(coalesce(nm, ''), 'АВЕКМНОРСТХУ', 'ABEKMHOPCTXY'), '\s+', '', 'g'));
  s := regexp_replace(s, '\.+-', '-', 'g');
  s := regexp_replace(s, '\(U\)$', '');
  s := regexp_replace(s, '\([^)]*\)', '', 'g');
  m := regexp_match(s, '(?<![A-Z])(BKU|BU|BT|BK|BC|PMK)(\d{2}.*)$');
  if m is null then return null; end if;
  w := m[1] || m[2];
  if w ~ 'O\.L\.[A-Z]|(^|-)L\.[KS]-' then return w; end if;
  return regexp_replace(m[2], '-\d+$', '');
end $$;
revoke execute on function public.blk_core(text) from anon, public;
grant execute on function public.blk_core(text) to authenticated;
