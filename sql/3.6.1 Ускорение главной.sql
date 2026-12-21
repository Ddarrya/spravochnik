-- =====================================================================
-- Справочник проектов 3.6.1 — ускорение главной страницы (ошибка statement timeout)
-- Запускать после «3.6 Навигация по блокам.sql». Можно запускать повторно. Данные не меняет.
--  1. Правила доступа к projects / blocks / items / marks: роль проверяется один раз на запрос,
--     а не на каждую строку (как в «Ускорение 3.0.4»; если в базе остались старые правила — заменятся).
--  2. Карточки проектов (get_projects) и полоски сверки (get_kit_stats): один проход по таблицам,
--     права проверяются один раз в начале, а не правилами на каждой строке.
--  3. Свежая статистика для планировщика после большого переноса.
-- В конце — одна строка для проверки (её снимок пришлите, если ошибка останется).
-- =====================================================================

-- 1. Правила доступа
do $$
declare t text;
begin
  foreach t in array array['projects', 'blocks', 'items', 'marks'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('drop policy if exists %I on public.%I', t || '_ins', t);
    execute format('drop policy if exists %I on public.%I', t || '_upd', t);
    execute format('drop policy if exists %I on public.%I', t || '_del', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.is_editor()))', t || '_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.is_editor())) with check ((select public.is_editor()))', t || '_upd', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.is_editor()))', t || '_del', t);
  end loop;
end $$;

create index if not exists blocks_key on public.blocks (project_key);
create index if not exists items_key on public.items (project_key);
create index if not exists block_kits_key on public.block_kits (project_key, core);

-- 2. Карточки проектов: один проход по таблицам
create or replace function public.get_projects() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if not public.is_member() then return '[]'::jsonb; end if;
  with b as (
    select project_key,
           count(*) filter (where floor <> '00') as blocks,
           count(*) filter (where floor = '00') as under
    from public.blocks group by project_key
  ), i as (
    select project_key, count(*) as items from public.items group by project_key
  ), s as (
    select project_key, jsonb_agg(section order by section) as sections from (
      select distinct project_key, section from public.blocks
      union select distinct project_key, section from public.items) q
    group by project_key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'key', p.key, 'name', p.name, 'c1', p.c1, 'c2', p.c2,
      'created', p.created_at, 'updated', p.updated_at, 'by', p.updated_by,
      'blocks', coalesce(b.blocks, 0), 'under', coalesce(b.under, 0), 'items', coalesce(i.items, 0),
      'sections', coalesce(s.sections, '[]'::jsonb)) order by p.updated_at desc), '[]'::jsonb)
  into res
  from public.projects p
  left join b on b.project_key = p.key
  left join i on i.project_key = p.key
  left join s on s.project_key = p.key;
  return res;
end $$;
revoke execute on function public.get_projects() from anon, public;
grant execute on function public.get_projects() to authenticated;

-- Полоски сверки: марка → ключ считается один раз на марку, а не на каждую строку
create or replace function public.get_kit_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if not public.is_member() then return '[]'::jsonb; end if;
  with n as (
    select project_key, section, name, count(*) as cnt from public.blocks group by project_key, section, name
  ), c as (
    select project_key, section, cnt, public.blk_core(name) as core from n
  )
  select coalesce(jsonb_agg(jsonb_build_object('key', project_key, 'sec', section, 'total', total, 'kit', kit) order by project_key, section), '[]'::jsonb)
  into res
  from (
    select c.project_key, c.section, sum(c.cnt) as total, coalesce(sum(c.cnt) filter (where k.core is not null), 0) as kit
    from c left join (select distinct project_key, core from public.block_kits) k on k.project_key = c.project_key and k.core = c.core
    where c.core is not null
    group by c.project_key, c.section
  ) t;
  return res;
end $$;
revoke execute on function public.get_kit_stats() from anon, public;
grant execute on function public.get_kit_stats() to authenticated;

-- 3. Статистика
analyze public.projects; analyze public.blocks; analyze public.items; analyze public.block_kits;

-- Проверка: сколько строк, «мёртвых» строк, долгих запросов прямо сейчас и сколько длится подсчёт карточек
select
  (select count(*) from public.blocks) as "блоков",
  (select count(*) from public.items) as "доборных",
  (select n_dead_tup from pg_stat_user_tables where relname = 'blocks' and schemaname = 'public') as "мёртвых строк blocks",
  (select count(*) from pg_stat_activity where state <> 'idle' and pid <> pg_backend_pid() and now() - query_start > interval '5 seconds') as "долгих запросов",
  (select count(*) from pg_locks l join pg_class r on r.oid = l.relation where r.relname in ('blocks', 'items', 'projects') and l.mode = 'AccessExclusiveLock') as "блокировок таблиц",
  (select round(extract(epoch from (clock_timestamp() - t0)) * 1000) from (select clock_timestamp() as t0) s, lateral (select jsonb_agg(x) from (select project_key, count(*) filter (where floor <> '00'), count(*) filter (where floor = '00') from public.blocks group by project_key) x) g) as "подсчёт блоков, мс";
