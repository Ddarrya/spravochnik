-- =====================================================================
-- Справочник проектов 3.6.0 — навигация «Главная → секция → этаж → блок»
-- Полоски сверки на карточках проектов и секций: сколько блоков (ОБ и СОБ)
-- уже имеют комплектацию из файла блока (таблица block_kits из 3.5).
-- Запускать после «3.5 Расшивка блоков.sql». Можно запускать повторно.
-- Данные не меняет: только добавляет две функции чтения.
-- =====================================================================

-- Марка блока → ключ комплектации (как blockKey в blocks.js):
-- 1702-6BT58-1.01L-2 → 58-1.01L; 1702-6BK58-1.01L-2(U) → 58-1.01L; СОБ — марка целиком: BU69.20-O.L.K-81A;
-- OBC, TK и прочее → null (не сверяется)
create or replace function public.blk_core(nm text) returns text
language plpgsql immutable set search_path = '' as $$
declare s text; m text[]; w text;
begin
  s := upper(regexp_replace(translate(coalesce(nm, ''), 'АВЕКМНОРСТХУ', 'ABEKMHOPCTXY'), '\s+', '', 'g'));
  s := regexp_replace(s, '\(U\)$', '');
  s := regexp_replace(s, '\([^)]*\)', '', 'g');
  m := regexp_match(s, '(?<![A-Z])(BKU|BU|BT|BK|BC|PMK)(\d{2}.*)$');
  if m is null then return null; end if;
  w := m[1] || m[2];
  if w ~ 'O\.L\.[A-Z]|(^|-)L\.[KS]-' then return w; end if;
  return regexp_replace(m[2], '-\d+$', '');
end $$;

-- Сводка по проектам и секциям: [{key, sec, total, kit}]
-- total — блоков, которые сверяются (ОБ и СОБ), kit — из них с комплектацией из файла блока
create or replace function public.get_kit_stats() returns jsonb
language sql stable set search_path = '' as $$
  with b as (
    select project_key, section, public.blk_core(name) as core from public.blocks
  )
  select coalesce(jsonb_agg(jsonb_build_object('key', project_key, 'sec', section, 'total', total, 'kit', kit) order by project_key, section), '[]'::jsonb)
  from (
    select b.project_key, b.section, count(*) as total,
      count(*) filter (where exists (select 1 from public.block_kits k where k.project_key = b.project_key and k.core = b.core)) as kit
    from b where b.core is not null
    group by b.project_key, b.section
  ) t
$$;

revoke execute on function public.blk_core(text), public.get_kit_stats() from anon, public;
grant execute on function public.blk_core(text), public.get_kit_stats() to authenticated;
