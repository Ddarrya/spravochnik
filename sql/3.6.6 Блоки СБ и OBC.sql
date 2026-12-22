-- =====================================================================
-- Справочник проектов 3.6.6 — блоки СБ (техкоридоры TK, кровельные L.S/L.K) и OBC (ниже нуля) в расшивке
-- Запускать после «3.6.4 Марка с лишней точкой.sql». Можно запускать повторно. Данные не меняет:
-- ключ марки для полосок сверки на карточках считается так же, как на сайте, и теперь учитывает TK и OBC.
--   69.29.TK-L.S-67A → TK-LS-67A;  1702-OBC59.25-3.C-04A → OBC59.25-3C-04A;  BK54.27-L.S-06B — марка целиком.
-- =====================================================================
create or replace function public.blk_core(nm text) returns text
language plpgsql immutable set search_path = '' as $$
declare s text; m text[]; w text;
begin
  s := upper(regexp_replace(translate(coalesce(nm, ''), 'АВЕКМНОРСТХУ', 'ABEKMHOPCTXY'), '\s+', '', 'g'));
  s := regexp_replace(s, '\.+-', '-', 'g');
  s := regexp_replace(s, '\(U\)$', '');
  s := regexp_replace(s, '\([^)]*\)', '', 'g');
  m := regexp_match(s, '(?<![A-Z])OBC(\d{2}.*)$');
  if m is not null then return 'OBC' || regexp_replace(m[1], '-(\d)\.([A-Z])-', '-\1\2-', 'g'); end if;
  m := regexp_match(s, '(?<![A-Z])TK-(.+)$');
  if m is not null then return 'TK-' || regexp_replace(m[1], '^([A-Z])\.([A-Z])-', '\1\2-'); end if;
  m := regexp_match(s, '(?<![A-Z])(BKU|BU|BT|BK|BC|PMK)(\d{2}.*)$');
  if m is null then return null; end if;
  w := m[1] || m[2];
  if w ~ 'O\.L\.[A-Z]|(^|-)L\.[KS]-' then return w; end if;
  return regexp_replace(m[2], '-\d+$', '');
end $$;
revoke execute on function public.blk_core(text) from anon, public;
grant execute on function public.blk_core(text) to authenticated;
