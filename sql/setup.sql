-- =====================================================================
-- Справочник проектов — база данных Supabase (версия 3.0, из v2.7)
-- Выполнить один раз: Supabase → SQL Editor → New query → вставить всё → Run.
-- Повторный запуск безопасен: таблицы и данные не удаляются, функции и правила обновляются.
-- =====================================================================

-- ---------- Пользователи и роли ----------
-- Роль: admin — всё + назначает роли; editor — загружает и удаляет; viewer — только смотрит;
-- pending — вошёл, но доступа ещё нет.
-- Сейчас каждый новый пользователь получает роль editor (как в Google-версии).
-- Когда понадобится назначать роли вручную, выполните:
--   alter table public.profiles alter column role set default 'pending';
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  name text not null default '',
  role text not null default 'editor' check (role in ('admin', 'editor', 'viewer', 'pending')),
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, coalesce(new.email, ''),
          coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', new.email, ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'pending')
$$;
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_role() in ('admin', 'editor', 'viewer')
$$;
create or replace function public.is_editor() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_role() in ('admin', 'editor')
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_role() = 'admin'
$$;

-- ---------- Данные справочника (столбцы — как листы Google Таблицы) ----------
create table if not exists public.projects (
  key text primary key,                 -- Шифр проекта (10.03)
  name text not null default '',        -- Проект
  c1 text not null default '',          -- Шифр проекта 1
  c2 text not null default '',          -- Шифр проекта 2
  created_at text not null default '',  -- Создан (ГГГГ-ММ-ДД ЧЧ:ММ, время Казахстана)
  updated_at text not null default '',  -- Обновлён
  updated_by text not null default ''   -- Кто обновил
);

create table if not exists public.blocks (
  id bigint generated always as identity primary key,
  project_name text not null default '', c1 text not null default '', c2 text not null default '',
  section text not null default '', floor text not null default '', pos text not null default '',
  name text not null default '',        -- Наименование блока
  uname text not null default '',       -- Уникальное наименование блока
  uid text not null default '',         -- Уникальный номер
  pns text not null default '', vsp text not null default '', npk text not null default '',
  project_key text not null default '', album text not null default '',
  uploaded_at text not null default '', uploaded_by text not null default '',
  uploaded_email text not null default ''  -- почта Google того, кто сохранил (ставит база)
);
create index if not exists blocks_key_sec on public.blocks (project_key, section);

create table if not exists public.items (
  id bigint generated always as identity primary key,
  project_name text not null default '', c1 text not null default '', c2 text not null default '',
  section text not null default '', type text not null default '', floor text not null default '',
  name text not null default '',
  project_key text not null default '', album text not null default '',
  uploaded_at text not null default '', uploaded_by text not null default '',
  uploaded_email text not null default ''
);
create index if not exists items_key_sec on public.items (project_key, section);

create table if not exists public.marks (     -- Ручные отметки
  id bigint generated always as identity primary key,
  album text not null default '', file text not null default '', page text not null default '',
  mark text not null default '', x text not null default '', y text not null default '',
  decision text not null default '', who text not null default '', at text not null default ''
);
create index if not exists marks_album on public.marks (album);

-- ---------- Доступ ----------
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.blocks enable row level security;
alter table public.items enable row level security;
alter table public.marks enable row level security;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_admin on public.profiles;
create policy profiles_admin on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

do $$
declare t text;
begin
  foreach t in array array['projects', 'blocks', 'items', 'marks'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_member())', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_editor()) with check (public.is_editor())', t || '_write', t);
  end loop;
end $$;

revoke all on public.profiles, public.projects, public.blocks, public.items, public.marks from anon;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.projects, public.blocks, public.items, public.marks to authenticated;

-- ---------- Функции для страницы ----------
create or replace function public.now_kz() returns text
language sql stable set search_path = '' as $$
  select to_char((now() at time zone 'UTC') + interval '5 hours', 'YYYY-MM-DD HH24:MI')
$$;

create or replace function public.my_email() returns text
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'email', '')
$$;

-- Карточки проектов с количествами
create or replace function public.get_projects() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x ->> 'updated' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'key', p.key, 'name', p.name, 'c1', p.c1, 'c2', p.c2,
      'created', p.created_at, 'updated', p.updated_at, 'by', p.updated_by,
      'blocks', (select count(*) from public.blocks b where b.project_key = p.key and b.floor <> '00'),
      'under', (select count(*) from public.blocks b where b.project_key = p.key and b.floor = '00'),
      'items', (select count(*) from public.items i where i.project_key = p.key),
      'sections', (select coalesce(jsonb_agg(s.section), '[]'::jsonb) from (
          select section from public.blocks where project_key = p.key
          union select section from public.items where project_key = p.key) s)
    ) as x
    from public.projects p
  ) t
$$;

-- Сохранить разбор альбома: заменить свою часть секции (under / above / all) целиком, одной операцией
create or replace function public.save_album(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  nm text := btrim(coalesce(p ->> 'project', ''));
  c1 text := btrim(coalesce(p ->> 'c1', ''));
  c2 text := btrim(coalesce(p ->> 'c2', ''));
  sec text := btrim(coalesce(p ->> 'section', ''));
  alb text := btrim(coalesce(p ->> 'album', ''));
  who text := btrim(coalesce(p ->> 'who', ''));
  part text := case when p ->> 'part' in ('under', 'above') then p ->> 'part' else 'all' end;
  k text; at text := public.now_kz(); em text := public.my_email(); nb int := 0; ni int := 0;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника. Попросите администратора дать вам роль «редактор».'; end if;
  if nm = '' then raise exception 'Не указано название проекта.'; end if;
  if c1 = '' then raise exception 'Не указан шифр проекта.'; end if;
  if sec = '' then raise exception 'Не указана секция.'; end if;
  k := concat_ws('.', nullif(c1, ''), nullif(c2, ''));
  if who = '' then who := coalesce(nullif(em, ''), 'не указан'); end if;

  insert into public.projects (key, name, c1, c2, created_at, updated_at, updated_by)
  values (k, nm, c1, c2, at, at, who)
  on conflict (key) do update set name = excluded.name, c1 = excluded.c1, c2 = excluded.c2,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;

  delete from public.blocks where project_key = k and section = sec
    and (part = 'all' or (part = 'under') = (floor = '00'));
  delete from public.items where project_key = k and section = sec
    and (part = 'all' or (part = 'under') = (floor = '00'));
  update public.blocks set project_name = nm where project_key = k and project_name <> nm;
  update public.items set project_name = nm where project_key = k and project_name <> nm;

  insert into public.blocks (project_name, c1, c2, section, floor, pos, name, uname, uid, pns, vsp, npk,
                             project_key, album, uploaded_at, uploaded_by, uploaded_email)
  select nm, c1, c2, sec, coalesce(r ->> 4, ''), coalesce(r ->> 5, ''), coalesce(r ->> 6, ''), coalesce(r ->> 7, ''),
         coalesce(r ->> 8, ''), coalesce(r ->> 9, ''), coalesce(r ->> 10, ''), coalesce(r ->> 11, ''),
         k, alb, at, who, em
  from jsonb_array_elements(coalesce(p -> 'blocks', '[]'::jsonb)) with ordinality as e(r, n) order by n;
  get diagnostics nb = row_count;

  insert into public.items (project_name, c1, c2, section, type, floor, name, project_key, album, uploaded_at, uploaded_by, uploaded_email)
  select nm, c1, c2, sec, coalesce(r ->> 4, ''), coalesce(r ->> 5, ''), coalesce(r ->> 6, ''), k, alb, at, who, em
  from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as e(r, n) order by n;
  get diagnostics ni = row_count;

  return jsonb_build_object('key', k, 'name', nm, 'section', sec, 'part', part, 'blocks', nb, 'items', ni, 'at', at);
end $$;

create or replace function public.rename_project(k text, nm text) returns boolean
language plpgsql set search_path = '' as $$
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника.'; end if;
  nm := btrim(coalesce(nm, ''));
  if nm = '' then raise exception 'Название не может быть пустым.'; end if;
  update public.projects set name = nm where key = k;
  if not found then raise exception 'Проект «%» не найден.', k; end if;
  update public.blocks set project_name = nm where project_key = k;
  update public.items set project_name = nm where project_key = k;
  return true;
end $$;

-- Удалить секцию; если секций не осталось — удаляется и карточка проекта
create or replace function public.delete_section(k text, sec text) returns jsonb
language plpgsql set search_path = '' as $$
declare left_rows int;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника.'; end if;
  delete from public.blocks where project_key = k and section = sec;
  delete from public.items where project_key = k and section = sec;
  select (select count(*) from public.blocks where project_key = k) + (select count(*) from public.items where project_key = k) into left_rows;
  if left_rows = 0 then delete from public.projects where key = k; end if;
  return jsonb_build_object('projectDeleted', left_rows = 0);
end $$;

-- Ручные отметки альбома: заменить целиком
create or replace function public.save_marks(alb text, list jsonb, who text) returns int
language plpgsql set search_path = '' as $$
declare n int := 0; at text := public.now_kz();
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника.'; end if;
  alb := btrim(coalesce(alb, ''));
  if alb = '' then return 0; end if;
  who := coalesce(nullif(btrim(coalesce(who, '')), ''), public.my_email());
  delete from public.marks where album = alb;
  insert into public.marks (album, file, page, mark, x, y, decision, who, at)
  select alb, coalesce(m ->> 'file', ''), coalesce(m ->> 'page', ''), coalesce(m ->> 'key', ''),
         coalesce(m ->> 'x', ''), coalesce(m ->> 'y', ''),
         case m ->> 'v' when 'in' then 'учитывать' when 'add' then 'добавлено вручную' else 'не учитывать' end,
         who, at
  from jsonb_array_elements(coalesce(list, '[]'::jsonb)) m;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.get_projects(), public.save_album(jsonb), public.rename_project(text, text),
  public.delete_section(text, text), public.save_marks(text, jsonb, text), public.my_role() from anon, public;
grant execute on function public.get_projects(), public.save_album(jsonb), public.rename_project(text, text),
  public.delete_section(text, text), public.save_marks(text, jsonb, text), public.my_role() to authenticated;

-- ===== Ускорение (3.0.4): правила доступа и карточки проектов =====

-- 1. Правила доступа: проверка роли один раз на запрос, а не на каждую строку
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

-- 2. Индексы по шифру проекта
create index if not exists blocks_key on public.blocks (project_key);
create index if not exists items_key on public.items (project_key);

-- 3. Карточки проектов: один проход по таблицам вместо подсчёта для каждого проекта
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

analyze public.blocks; analyze public.items; analyze public.projects;

-- ===== Ручные правки (3.1) =====
-- Какие поля строки исправлены вручную (name, pns, vsp, npk); для доборных — исходное наименование из КЖ
alter table public.blocks add column if not exists edited text[] not null default '{}';
alter table public.items add column if not exists edited text[] not null default '{}';
alter table public.items add column if not exists orig_name text not null default '';

-- Журнал ручных правок: кто, когда, было → стало
create table if not exists public.edits_log (
  id bigint generated always as identity primary key,
  at text not null default '', who text not null default '', email text not null default '',
  kind text not null default '',          -- блок / доборное
  project_key text not null default '', section text not null default '', floor text not null default '',
  pos text not null default '', uid text not null default '', type text not null default '',
  field text not null default '', old_value text not null default '', new_value text not null default ''
);
create index if not exists edits_log_key on public.edits_log (project_key, section);
alter table public.edits_log enable row level security;
drop policy if exists edits_log_read on public.edits_log;
create policy edits_log_read on public.edits_log for select to authenticated using ((select public.is_member()));
revoke all on public.edits_log from anon;
grant select on public.edits_log to authenticated;

-- Сохранить ручные правки: p = {who, blocks: [{id, name?, pns?, vsp?, npk?}], items: [{id, name}]}
create or replace function public.edit_rows(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  at text := public.now_kz(); em text := public.my_email();
  who text := coalesce(nullif(btrim(coalesce(p ->> 'who', '')), ''), public.my_email());
  e jsonb; r public.blocks; it public.items; f text; nv text; ov text; nb int := 0; ni int := 0; ch boolean;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника. Попросите администратора дать вам роль «редактор».'; end if;
  for e in select * from jsonb_array_elements(coalesce(p -> 'blocks', '[]'::jsonb)) loop
    select * into r from public.blocks where id = (e ->> 'id')::bigint for update;
    if not found then raise exception 'Строка блока не найдена — обновите страницу (возможно, секцию загрузили заново).'; end if;
    ch := false;
    foreach f in array array['name', 'pns', 'vsp', 'npk'] loop
      if not e ? f then continue; end if;
      nv := btrim(coalesce(e ->> f, ''));
      ov := case f when 'name' then r.name when 'pns' then r.pns when 'vsp' then r.vsp else r.npk end;
      if nv = ov then continue; end if;
      if f = 'name' then r.name := nv; r.uname := case when nv = '' then '' else nv || '+' || r.uid end;
      elsif f = 'pns' then r.pns := nv; elsif f = 'vsp' then r.vsp := nv; else r.npk := nv; end if;
      if not f = any(r.edited) then r.edited := r.edited || f; end if;
      insert into public.edits_log (at, who, email, kind, project_key, section, floor, pos, uid, field, old_value, new_value)
      values (at, who, em, 'блок', r.project_key, r.section, r.floor, r.pos, r.uid,
              case f when 'name' then 'Наименование блока' when 'pns' then 'ПНС' when 'vsp' then 'ВСП' else 'НПК' end, ov, nv);
      ch := true;
    end loop;
    if ch then
      update public.blocks set name = r.name, uname = r.uname, pns = r.pns, vsp = r.vsp, npk = r.npk, edited = r.edited where id = r.id;
      nb := nb + 1;
    end if;
  end loop;
  for e in select * from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) loop
    select * into it from public.items where id = (e ->> 'id')::bigint for update;
    if not found then raise exception 'Строка доборного изделия не найдена — обновите страницу.'; end if;
    nv := btrim(coalesce(e ->> 'name', ''));
    if nv = '' then raise exception 'Наименование доборного изделия не может быть пустым.'; end if;
    if nv = it.name then continue; end if;
    insert into public.edits_log (at, who, email, kind, project_key, section, floor, type, field, old_value, new_value)
    values (at, who, em, 'доборное', it.project_key, it.section, it.floor, it.type, 'Наименование изделия', it.name, nv);
    update public.items set orig_name = case when orig_name = '' then name else orig_name end,
      name = nv, edited = case when 'name' = any(edited) then edited else edited || 'name'::text end where id = it.id;
    ni := ni + 1;
  end loop;
  return jsonb_build_object('blocks', nb, 'items', ni, 'at', at);
end $$;
revoke execute on function public.edit_rows(jsonb) from anon, public;
grant execute on function public.edit_rows(jsonb) to authenticated;

-- Сохранение альбома: ручные правки переносятся на новые строки
--   блоки — по уникальному номеру; доборные — по типу, этажу и исходному наименованию из КЖ
create or replace function public.save_album(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  nm text := btrim(coalesce(p ->> 'project', ''));
  c1 text := btrim(coalesce(p ->> 'c1', ''));
  c2 text := btrim(coalesce(p ->> 'c2', ''));
  sec text := btrim(coalesce(p ->> 'section', ''));
  alb text := btrim(coalesce(p ->> 'album', ''));
  who text := btrim(coalesce(p ->> 'who', ''));
  part text := case when p ->> 'part' in ('under', 'above') then p ->> 'part' else 'all' end;
  k text; at text := public.now_kz(); em text := public.my_email(); nb int := 0; ni int := 0;
  kept_b jsonb; kept_i jsonb; nkb int := 0; nki int := 0;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника. Попросите администратора дать вам роль «редактор».'; end if;
  if nm = '' then raise exception 'Не указано название проекта.'; end if;
  if c1 = '' then raise exception 'Не указан шифр проекта.'; end if;
  if sec = '' then raise exception 'Не указана секция.'; end if;
  k := concat_ws('.', nullif(c1, ''), nullif(c2, ''));
  if who = '' then who := coalesce(nullif(em, ''), 'не указан'); end if;

  -- ручные правки заменяемой части
  select jsonb_agg(jsonb_build_object('uid', uid, 'edited', edited, 'name', name, 'pns', pns, 'vsp', vsp, 'npk', npk)) into kept_b
  from public.blocks where project_key = k and section = sec and cardinality(edited) > 0
    and (part = 'all' or (part = 'under') = (floor = '00'));
  select jsonb_agg(jsonb_build_object('type', type, 'floor', floor, 'orig', orig_name, 'name', name, 'edited', edited) order by id) into kept_i
  from public.items where project_key = k and section = sec and cardinality(edited) > 0
    and (part = 'all' or (part = 'under') = (floor = '00'));

  insert into public.projects (key, name, c1, c2, created_at, updated_at, updated_by)
  values (k, nm, c1, c2, at, at, who)
  on conflict (key) do update set name = excluded.name, c1 = excluded.c1, c2 = excluded.c2,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;

  delete from public.blocks where project_key = k and section = sec
    and (part = 'all' or (part = 'under') = (floor = '00'));
  delete from public.items where project_key = k and section = sec
    and (part = 'all' or (part = 'under') = (floor = '00'));
  update public.blocks set project_name = nm where project_key = k and project_name <> nm;
  update public.items set project_name = nm where project_key = k and project_name <> nm;

  insert into public.blocks (project_name, c1, c2, section, floor, pos, name, uname, uid, pns, vsp, npk,
                             project_key, album, uploaded_at, uploaded_by, uploaded_email)
  select nm, c1, c2, sec, coalesce(r ->> 4, ''), coalesce(r ->> 5, ''), coalesce(r ->> 6, ''), coalesce(r ->> 7, ''),
         coalesce(r ->> 8, ''), coalesce(r ->> 9, ''), coalesce(r ->> 10, ''), coalesce(r ->> 11, ''),
         k, alb, at, who, em
  from jsonb_array_elements(coalesce(p -> 'blocks', '[]'::jsonb)) with ordinality as e(r, n) order by n;
  get diagnostics nb = row_count;

  insert into public.items (project_name, c1, c2, section, type, floor, name, project_key, album, uploaded_at, uploaded_by, uploaded_email)
  select nm, c1, c2, sec, coalesce(r ->> 4, ''), coalesce(r ->> 5, ''), coalesce(r ->> 6, ''), k, alb, at, who, em
  from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as e(r, n) order by n;
  get diagnostics ni = row_count;

  if kept_b is not null then
    update public.blocks b set
      name = case when 'name' = any(q.edited) then q.name else b.name end,
      uname = case when 'name' = any(q.edited) then (case when q.name = '' then '' else q.name || '+' || b.uid end) else b.uname end,
      pns = case when 'pns' = any(q.edited) then q.pns else b.pns end,
      vsp = case when 'vsp' = any(q.edited) then q.vsp else b.vsp end,
      npk = case when 'npk' = any(q.edited) then q.npk else b.npk end,
      edited = q.edited
    from jsonb_to_recordset(kept_b) as q(uid text, edited text[], name text, pns text, vsp text, npk text)
    where b.project_key = k and b.section = sec and b.uploaded_at = at and b.album = alb and b.uid = q.uid and b.uid <> '';
    get diagnostics nkb = row_count;
  end if;
  if kept_i is not null then
    with q as (
      select x.*, row_number() over (partition by x.type, x.floor, x.orig order by x.n) as rn
      from rows from (jsonb_to_recordset(kept_i) as (type text, floor text, orig text, name text, edited text[])) with ordinality as x(type, floor, orig, name, edited, n)
    ), t as (
      select id, type, floor, name, row_number() over (partition by type, floor, name order by id) as rn
      from public.items where project_key = k and section = sec and uploaded_at = at and album = alb
    )
    update public.items i set orig_name = q.orig, name = q.name, edited = q.edited
    from q join t on t.type = q.type and t.floor = q.floor and t.name = q.orig and t.rn = q.rn
    where i.id = t.id;
    get diagnostics nki = row_count;
  end if;

  return jsonb_build_object('key', k, 'name', nm, 'section', sec, 'part', part, 'blocks', nb, 'items', ni, 'at', at,
    'keptBlocks', nkb, 'lostBlocks', coalesce(jsonb_array_length(kept_b), 0) - nkb,
    'keptItems', nki, 'lostItems', coalesce(jsonb_array_length(kept_i), 0) - nki);
end $$;
revoke execute on function public.save_album(jsonb) from anon, public;
grant execute on function public.save_album(jsonb) to authenticated;

-- ===== v3.2: поиск по всей базе =====

create or replace function public.search_all(q text)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with p as (
    select '%' || replace(replace(replace(trim(q), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat
  ),
  b as (
    select x.id, x.project_key, x.project_name, x.section, x.floor, x.pos, x.name, x.uid, x.pns, x.vsp, x.npk
    from public.blocks x, p
    where length(trim(q)) >= 2
      and (x.name ilike p.pat or x.uid ilike p.pat or x.uname ilike p.pat
           or x.pns ilike p.pat or x.vsp ilike p.pat or x.npk ilike p.pat)
  ),
  i as (
    select x.id, x.project_key, x.project_name, x.section, x.type, x.floor, x.name
    from public.items x, p
    where length(trim(q)) >= 2 and x.name ilike p.pat
  )
  select jsonb_build_object(
    'nb', (select count(*) from b),
    'ni', (select count(*) from i),
    'blocks', coalesce((select jsonb_agg(to_jsonb(s)) from
        (select * from b order by project_key, section, floor, pos limit 300) s), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(to_jsonb(s)) from
        (select * from i order by project_key, section, type, floor limit 300) s), '[]'::jsonb)
  );
$$;

grant execute on function public.search_all(text) to authenticated;


-- ===== Версии КЖ (3.4) =====
-- У каждой загрузки КЖ секции — своя версия: дата, кто, альбом, «что выдано», памятка и список изменений
-- относительно прошлой загрузки (добавлено / удалено / изменена марка / комплектация).
-- Догрузка (например, плит) не трогает уже загруженные блоки: расположение и ручные правки остаются,
-- изменения из нового КЖ применяются только те, что приняты в окне сохранения.
-- Выполнить один раз: Supabase → SQL Editor → New query → вставить всё → Run. Повторный запуск безопасен.

create table if not exists public.kzh_versions (
  id bigint generated always as identity primary key,
  project_key text not null default '',
  section text not null default '',
  part text not null default 'all',          -- under / above / all
  n int not null default 1,                  -- номер версии в секции
  at text not null default '',               -- ГГГГ-ММ-ДД ЧЧ:ММ, время Казахстана
  who text not null default '', email text not null default '',
  album text not null default '',
  issued text not null default '',           -- что выдано: «ОБ и СОБ», «плиты» …
  note text not null default '',             -- памятка
  mode text not null default '',             -- first / merge / replace / before
  blocks int not null default 0, items int not null default 0,   -- строк в части секции после сохранения
  changes jsonb not null default '[]'::jsonb -- [{k:'b'|'i', a:'add'|'del'|'mark'|'kit'|'name', fl, pos, type, old, new, ok}]
);
create index if not exists kzh_versions_key on public.kzh_versions (project_key, section);
alter table public.kzh_versions enable row level security;
drop policy if exists kzh_versions_read on public.kzh_versions;
create policy kzh_versions_read on public.kzh_versions for select to authenticated using ((select public.is_member()));
drop policy if exists kzh_versions_ins on public.kzh_versions;
create policy kzh_versions_ins on public.kzh_versions for insert to authenticated with check ((select public.is_editor()));
drop policy if exists kzh_versions_upd on public.kzh_versions;
create policy kzh_versions_upd on public.kzh_versions for update to authenticated using ((select public.is_editor())) with check ((select public.is_editor()));
drop policy if exists kzh_versions_del on public.kzh_versions;
create policy kzh_versions_del on public.kzh_versions for delete to authenticated using ((select public.is_editor()));
revoke all on public.kzh_versions from anon;
grant select, insert, update, delete on public.kzh_versions to authenticated;

-- ===== Ручное удаление строк (3.4) =====
-- Удалённая вручную строка записывается сюда, чтобы при догрузке КЖ она не вернулась молча:
-- в окне изменений такая позиция показывается неотмеченной с пометкой «удалено вручную».
create table if not exists public.manual_dels (
  id bigint generated always as identity primary key,
  project_key text not null default '', section text not null default '',
  kind text not null default '',             -- b — блок, i — доборное
  floor text not null default '', pos text not null default '', uid text not null default '',
  type text not null default '', name text not null default '', orig text not null default '',
  pns text not null default '', vsp text not null default '', npk text not null default '',
  at text not null default '', who text not null default '', email text not null default ''
);
create index if not exists manual_dels_key on public.manual_dels (project_key, section);
alter table public.manual_dels enable row level security;
drop policy if exists manual_dels_read on public.manual_dels;
create policy manual_dels_read on public.manual_dels for select to authenticated using ((select public.is_member()));
drop policy if exists manual_dels_del on public.manual_dels;
create policy manual_dels_del on public.manual_dels for delete to authenticated using ((select public.is_editor()));
revoke all on public.manual_dels from anon;
grant select, delete on public.manual_dels to authenticated;

-- Ручные правки (3.4): как в 3.1 + удаление строки ({id, del: true})
create or replace function public.edit_rows(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  at text := public.now_kz(); em text := public.my_email();
  who text := coalesce(nullif(btrim(coalesce(p ->> 'who', '')), ''), public.my_email());
  e jsonb; r public.blocks; it public.items; f text; nv text; ov text; nb int := 0; ni int := 0; nd int := 0; ch boolean;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника. Попросите администратора дать вам роль «редактор».'; end if;
  for e in select * from jsonb_array_elements(coalesce(p -> 'blocks', '[]'::jsonb)) loop
    select * into r from public.blocks where id = (e ->> 'id')::bigint for update;
    if not found then raise exception 'Строка блока не найдена — обновите страницу (возможно, секцию загрузили заново).'; end if;
    if coalesce((e ->> 'del')::boolean, false) then
      insert into public.edits_log (at, who, email, kind, project_key, section, floor, pos, uid, field, old_value, new_value)
      values (at, who, em, 'блок', r.project_key, r.section, r.floor, r.pos, r.uid, 'Строка удалена', r.name, '');
      insert into public.manual_dels (project_key, section, kind, floor, pos, uid, name, pns, vsp, npk, at, who, email)
      values (r.project_key, r.section, 'b', r.floor, r.pos, r.uid, r.name, r.pns, r.vsp, r.npk, at, who, em);
      delete from public.blocks where id = r.id;
      nd := nd + 1;
      continue;
    end if;
    ch := false;
    foreach f in array array['name', 'pns', 'vsp', 'npk'] loop
      if not e ? f then continue; end if;
      nv := btrim(coalesce(e ->> f, ''));
      ov := case f when 'name' then r.name when 'pns' then r.pns when 'vsp' then r.vsp else r.npk end;
      if nv = ov then continue; end if;
      if f = 'name' then r.name := nv; r.uname := case when nv = '' then '' else nv || '+' || r.uid end;
      elsif f = 'pns' then r.pns := nv; elsif f = 'vsp' then r.vsp := nv; else r.npk := nv; end if;
      if not f = any(r.edited) then r.edited := r.edited || f; end if;
      insert into public.edits_log (at, who, email, kind, project_key, section, floor, pos, uid, field, old_value, new_value)
      values (at, who, em, 'блок', r.project_key, r.section, r.floor, r.pos, r.uid,
              case f when 'name' then 'Наименование блока' when 'pns' then 'ПНС' when 'vsp' then 'ВСП' else 'НПК' end, ov, nv);
      ch := true;
    end loop;
    if ch then
      update public.blocks set name = r.name, uname = r.uname, pns = r.pns, vsp = r.vsp, npk = r.npk, edited = r.edited where id = r.id;
      nb := nb + 1;
    end if;
  end loop;
  for e in select * from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) loop
    select * into it from public.items where id = (e ->> 'id')::bigint for update;
    if not found then raise exception 'Строка доборного изделия не найдена — обновите страницу.'; end if;
    if coalesce((e ->> 'del')::boolean, false) then
      insert into public.edits_log (at, who, email, kind, project_key, section, floor, type, field, old_value, new_value)
      values (at, who, em, 'доборное', it.project_key, it.section, it.floor, it.type, 'Строка удалена', it.name, '');
      insert into public.manual_dels (project_key, section, kind, floor, type, name, orig, at, who, email)
      values (it.project_key, it.section, 'i', it.floor, it.type, it.name, case when it.orig_name = '' then it.name else it.orig_name end, at, who, em);
      delete from public.items where id = it.id;
      nd := nd + 1;
      continue;
    end if;
    nv := btrim(coalesce(e ->> 'name', ''));
    if nv = '' then raise exception 'Наименование доборного изделия не может быть пустым.'; end if;
    if nv = it.name then continue; end if;
    insert into public.edits_log (at, who, email, kind, project_key, section, floor, type, field, old_value, new_value)
    values (at, who, em, 'доборное', it.project_key, it.section, it.floor, it.type, 'Наименование изделия', it.name, nv);
    update public.items set orig_name = case when orig_name = '' then name else orig_name end,
      name = nv, edited = case when 'name' = any(edited) then edited else edited || 'name'::text end where id = it.id;
    ni := ni + 1;
  end loop;
  return jsonb_build_object('blocks', nb, 'items', ni, 'deleted', nd, 'at', at);
end $$;
revoke execute on function public.edit_rows(jsonb) from anon, public;
grant execute on function public.edit_rows(jsonb) to authenticated;

-- Сохранение альбома (3.4): как в 3.1 + версия КЖ.
--   p.version  = {issued, note, mode, changes}  — запись в журнал версий
--   p.dropEdits = {uid: ['name', 'pns', …]}     — ручные правки, которые заменяются принятым изменением из КЖ
--   p.restoredDels = [id, …]                     — удалённые вручную позиции, которые снова приняты из КЖ
create or replace function public.save_album(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  nm text := btrim(coalesce(p ->> 'project', ''));
  c1 text := btrim(coalesce(p ->> 'c1', ''));
  c2 text := btrim(coalesce(p ->> 'c2', ''));
  sec text := btrim(coalesce(p ->> 'section', ''));
  alb text := btrim(coalesce(p ->> 'album', ''));
  who text := btrim(coalesce(p ->> 'who', ''));
  part text := case when p ->> 'part' in ('under', 'above') then p ->> 'part' else 'all' end;
  ver jsonb := coalesce(p -> 'version', '{}'::jsonb);
  drop_ed jsonb := coalesce(p -> 'dropEdits', '{}'::jsonb);
  k text; at text := public.now_kz(); em text := public.my_email(); nb int := 0; ni int := 0;
  kept_b jsonb; kept_i jsonb; nkb int := 0; nki int := 0;
  old_b int := 0; old_i int := 0; old_at text; old_alb text; old_by text; old_em text; vn int;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника. Попросите администратора дать вам роль «редактор».'; end if;
  if nm = '' then raise exception 'Не указано название проекта.'; end if;
  if c1 = '' then raise exception 'Не указан шифр проекта.'; end if;
  if sec = '' then raise exception 'Не указана секция.'; end if;
  k := concat_ws('.', nullif(c1, ''), nullif(c2, ''));
  if who = '' then who := coalesce(nullif(em, ''), 'не указан'); end if;

  -- версия 1 для секции, загруженной до учёта версий: из того, что уже лежит в базе
  if not exists (select 1 from public.kzh_versions where project_key = k and section = sec) then
    select count(*), max(uploaded_at) into old_b, old_at from public.blocks where project_key = k and section = sec;
    select count(*) into old_i from public.items where project_key = k and section = sec;
    if old_b + old_i > 0 then
      select x.album, x.uploaded_by, x.uploaded_email, x.uploaded_at into old_alb, old_by, old_em, old_at from (
        select album, uploaded_by, uploaded_email, uploaded_at from public.blocks where project_key = k and section = sec
        union all select album, uploaded_by, uploaded_email, uploaded_at from public.items where project_key = k and section = sec
      ) x order by x.uploaded_at desc limit 1;
      insert into public.kzh_versions (project_key, section, part, n, at, who, email, album, issued, note, mode, blocks, items)
      values (k, sec, 'all', 1, coalesce(old_at, ''), coalesce(old_by, ''), coalesce(old_em, ''), coalesce(old_alb, ''),
              '', 'Загружено до учёта версий', 'before', old_b, old_i);
    end if;
  end if;

  -- ручные правки заменяемой части (кроме тех, что заменяются принятыми изменениями КЖ)
  select jsonb_agg(jsonb_build_object('uid', uid,
           'edited', array(select f from unnest(edited) f
                           where not coalesce(drop_ed -> uid, '[]'::jsonb) ? f),
           'name', name, 'pns', pns, 'vsp', vsp, 'npk', npk)) into kept_b
  from public.blocks where project_key = k and section = sec and cardinality(edited) > 0
    and (part = 'all' or (part = 'under') = (floor = '00'));
  select jsonb_agg(jsonb_build_object('type', type, 'floor', floor, 'orig', orig_name, 'name', name, 'edited', edited) order by id) into kept_i
  from public.items where project_key = k and section = sec and cardinality(edited) > 0
    and (part = 'all' or (part = 'under') = (floor = '00'));

  insert into public.projects (key, name, c1, c2, created_at, updated_at, updated_by)
  values (k, nm, c1, c2, at, at, who)
  on conflict (key) do update set name = excluded.name, c1 = excluded.c1, c2 = excluded.c2,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;

  delete from public.blocks where project_key = k and section = sec
    and (part = 'all' or (part = 'under') = (floor = '00'));
  delete from public.items where project_key = k and section = sec
    and (part = 'all' or (part = 'under') = (floor = '00'));
  update public.blocks set project_name = nm where project_key = k and project_name <> nm;
  update public.items set project_name = nm where project_key = k and project_name <> nm;

  insert into public.blocks (project_name, c1, c2, section, floor, pos, name, uname, uid, pns, vsp, npk,
                             project_key, album, uploaded_at, uploaded_by, uploaded_email)
  select nm, c1, c2, sec, coalesce(r ->> 4, ''), coalesce(r ->> 5, ''), coalesce(r ->> 6, ''), coalesce(r ->> 7, ''),
         coalesce(r ->> 8, ''), coalesce(r ->> 9, ''), coalesce(r ->> 10, ''), coalesce(r ->> 11, ''),
         k, alb, at, who, em
  from jsonb_array_elements(coalesce(p -> 'blocks', '[]'::jsonb)) with ordinality as e(r, n) order by n;
  get diagnostics nb = row_count;

  insert into public.items (project_name, c1, c2, section, type, floor, name, project_key, album, uploaded_at, uploaded_by, uploaded_email)
  select nm, c1, c2, sec, coalesce(r ->> 4, ''), coalesce(r ->> 5, ''), coalesce(r ->> 6, ''), k, alb, at, who, em
  from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as e(r, n) order by n;
  get diagnostics ni = row_count;

  if kept_b is not null then
    update public.blocks b set
      name = case when 'name' = any(q.edited) then q.name else b.name end,
      uname = case when 'name' = any(q.edited) then (case when q.name = '' then '' else q.name || '+' || b.uid end) else b.uname end,
      pns = case when 'pns' = any(q.edited) then q.pns else b.pns end,
      vsp = case when 'vsp' = any(q.edited) then q.vsp else b.vsp end,
      npk = case when 'npk' = any(q.edited) then q.npk else b.npk end,
      edited = q.edited
    from jsonb_to_recordset(kept_b) as q(uid text, edited text[], name text, pns text, vsp text, npk text)
    where b.project_key = k and b.section = sec and b.uploaded_at = at and b.album = alb and b.uid = q.uid and b.uid <> ''
      and cardinality(q.edited) > 0;
    get diagnostics nkb = row_count;
  end if;
  if kept_i is not null then
    with q as (
      select x.*, row_number() over (partition by x.type, x.floor, x.orig order by x.n) as rn
      from rows from (jsonb_to_recordset(kept_i) as (type text, floor text, orig text, name text, edited text[])) with ordinality as x(type, floor, orig, name, edited, n)
    ), t as (
      select id, type, floor, name, row_number() over (partition by type, floor, name order by id) as rn
      from public.items where project_key = k and section = sec and uploaded_at = at and album = alb
    )
    update public.items i set orig_name = q.orig, name = q.name, edited = q.edited
    from q join t on t.type = q.type and t.floor = q.floor and t.name = q.orig and t.rn = q.rn
    where i.id = t.id;
    get diagnostics nki = row_count;
  end if;

  -- удалённые вручную позиции, которые снова приняты из КЖ, больше не считаются удалёнными
  if jsonb_typeof(p -> 'restoredDels') = 'array' then
    delete from public.manual_dels d where d.project_key = k and d.section = sec
      and d.id in (select (x #>> '{}')::bigint from jsonb_array_elements(p -> 'restoredDels') x);
  end if;

  -- версия КЖ
  select coalesce(max(n), 0) + 1 into vn from public.kzh_versions where project_key = k and section = sec;
  insert into public.kzh_versions (project_key, section, part, n, at, who, email, album, issued, note, mode, blocks, items, changes)
  values (k, sec, part, vn, at, who, em, alb,
          btrim(coalesce(ver ->> 'issued', '')), btrim(coalesce(ver ->> 'note', '')),
          coalesce(nullif(ver ->> 'mode', ''), case when vn = 1 then 'first' else 'replace' end),
          nb, ni, case when jsonb_typeof(ver -> 'changes') = 'array' then ver -> 'changes' else '[]'::jsonb end);

  return jsonb_build_object('key', k, 'name', nm, 'section', sec, 'part', part, 'blocks', nb, 'items', ni, 'at', at,
    'version', vn,
    'keptBlocks', nkb, 'lostBlocks', (select count(*) from jsonb_array_elements(coalesce(kept_b, '[]'::jsonb)) e where jsonb_array_length(e -> 'edited') > 0) - nkb,
    'keptItems', nki, 'lostItems', coalesce(jsonb_array_length(kept_i), 0) - nki);
end $$;
revoke execute on function public.save_album(jsonb) from anon, public;
grant execute on function public.save_album(jsonb) to authenticated;

-- Изменить «что выдано» и памятку версии
create or replace function public.kzh_version_note(vid bigint, issued text, note text) returns boolean
language plpgsql set search_path = '' as $$
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника.'; end if;
  update public.kzh_versions set issued = btrim(coalesce(kzh_version_note.issued, '')), note = btrim(coalesce(kzh_version_note.note, ''))
  where id = vid;
  if not found then raise exception 'Версия не найдена — обновите страницу.'; end if;
  return true;
end $$;
revoke execute on function public.kzh_version_note(bigint, text, text) from anon, public;
grant execute on function public.kzh_version_note(bigint, text, text) to authenticated;

-- Удаление секции удаляет и её версии
create or replace function public.delete_section(k text, sec text) returns jsonb
language plpgsql set search_path = '' as $$
declare left_rows int;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника.'; end if;
  delete from public.blocks where project_key = k and section = sec;
  delete from public.items where project_key = k and section = sec;
  delete from public.kzh_versions where project_key = k and section = sec;
  delete from public.manual_dels where project_key = k and section = sec;
  select (select count(*) from public.blocks where project_key = k) + (select count(*) from public.items where project_key = k) into left_rows;
  if left_rows = 0 then delete from public.projects where key = k; end if;
  return jsonb_build_object('projectDeleted', left_rows = 0);
end $$;
revoke execute on function public.delete_section(text, text) from anon, public;
grant execute on function public.delete_section(text, text) to authenticated;


-- ===== Расшивка блоков (3.5) =====
-- Комплектация объёмного блока из его PDF (лист «Комплектация блока» → «Спецификация комплектации блока»).
-- Одна строка на марку блока в проекте. Марка без шифра, типа блока и номера формы:
--   1702-6BT58-1.01L-2, 1702-6BK58-1.01L-2(U) → 58-1.01L;  СОБ — марка целиком: BU69.20-O.L.K-81A.
-- items: [{m: 'PNC-29A', name: 'Панель PNC-29A (ОК-7)', qty: 1, kind: 'a' (сборная единица) | 'd' (деталь), u: true — позиция «U»}]
-- Справочник блоков не меняется: сверка и комплектация СОБ считаются на странице.
-- Выполнить один раз: Supabase → SQL Editor → New query → вставить всё → Run. Повторный запуск безопасен.

create table if not exists public.block_kits (
  id bigint generated always as identity primary key,
  project_key text not null default '',
  core text not null default '',             -- марка без шифра: 58-1.01L / BU69.20-O.L.K-81A
  sob boolean not null default false,        -- СОБ
  marks text[] not null default '{}',        -- марки с листа: BU58-1.01L, BT58-1.01L, BK58-1.01L, BKU58-1.01L
  items jsonb not null default '[]'::jsonb,
  files jsonb not null default '[]'::jsonb,  -- имена PDF, из которых взята комплектация
  at text not null default '',               -- ГГГГ-ММ-ДД ЧЧ:ММ, время Казахстана
  who text not null default '', email text not null default '',
  unique (project_key, core)
);
alter table public.block_kits enable row level security;
drop policy if exists block_kits_read on public.block_kits;
create policy block_kits_read on public.block_kits for select to authenticated using ((select public.is_member()));
drop policy if exists block_kits_ins on public.block_kits;
create policy block_kits_ins on public.block_kits for insert to authenticated with check ((select public.is_editor()));
drop policy if exists block_kits_upd on public.block_kits;
create policy block_kits_upd on public.block_kits for update to authenticated using ((select public.is_editor())) with check ((select public.is_editor()));
drop policy if exists block_kits_del on public.block_kits;
create policy block_kits_del on public.block_kits for delete to authenticated using ((select public.is_editor()));
revoke all on public.block_kits from anon;
grant select, insert, update, delete on public.block_kits to authenticated;

-- Сохранить комплектации: p = {key, who, kits: [{core, sob, marks, items, files}]}.
-- Марка, которая уже есть, заменяется; имена файлов добавляются к прежним.
create or replace function public.save_block_kits(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  k text := btrim(coalesce(p ->> 'key', ''));
  v_who text := btrim(coalesce(p ->> 'who', ''));
  v_at text := public.now_kz(); em text := public.my_email();
  x jsonb; c text; ok_old public.block_kits; nadd int := 0; nupd int := 0; nsame int := 0;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника. Попросите администратора дать вам роль «редактор».'; end if;
  if k = '' then raise exception 'Не указан шифр проекта.'; end if;
  if not exists (select 1 from public.projects where key = k) then raise exception 'Проект «%» не найден — сначала загрузите КЖ2.', k; end if;
  if v_who = '' then v_who := coalesce(nullif(em, ''), 'не указан'); end if;
  for x in select * from jsonb_array_elements(coalesce(p -> 'kits', '[]'::jsonb)) loop
    c := btrim(coalesce(x ->> 'core', ''));
    if c = '' then continue; end if;
    select * into ok_old from public.block_kits where project_key = k and core = c for update;
    if not found then
      insert into public.block_kits (project_key, core, sob, marks, items, files, at, who, email)
      values (k, c, coalesce((x ->> 'sob')::boolean, false),
              array(select jsonb_array_elements_text(coalesce(x -> 'marks', '[]'::jsonb))),
              coalesce(x -> 'items', '[]'::jsonb), coalesce(x -> 'files', '[]'::jsonb), v_at, v_who, em);
      nadd := nadd + 1;
    else
      if ok_old.items = coalesce(x -> 'items', '[]'::jsonb) then nsame := nsame + 1; else nupd := nupd + 1; end if;
      update public.block_kits set
        sob = coalesce((x ->> 'sob')::boolean, false),
        marks = array(select distinct m from unnest(ok_old.marks || array(select jsonb_array_elements_text(coalesce(x -> 'marks', '[]'::jsonb)))) m order by m),
        items = coalesce(x -> 'items', '[]'::jsonb),
        files = (select coalesce(jsonb_agg(distinct f), '[]'::jsonb) from jsonb_array_elements(ok_old.files || coalesce(x -> 'files', '[]'::jsonb)) f),
        at = v_at, who = v_who, email = em
      where id = ok_old.id;
    end if;
  end loop;
  return jsonb_build_object('added', nadd, 'updated', nupd, 'same', nsame, 'at', v_at);
end $$;
revoke execute on function public.save_block_kits(jsonb) from anon, public;
grant execute on function public.save_block_kits(jsonb) to authenticated;

-- Удалить комплектацию одной марки
create or replace function public.delete_block_kit(k text, c text) returns boolean
language plpgsql set search_path = '' as $$
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение справочника.'; end if;
  delete from public.block_kits where project_key = k and core = c;
  return found;
end $$;
revoke execute on function public.delete_block_kit(text, text) from anon, public;
grant execute on function public.delete_block_kit(text, text) to authenticated;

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

-- ===== 3.6.1: ускорение главной (полоски сверки: ключ марки один раз на марку) =====
create index if not exists blocks_key on public.blocks (project_key);
create index if not exists items_key on public.items (project_key);
create index if not exists block_kits_key on public.block_kits (project_key, core);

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


-- ===== 3.6.4: марка с лишней точкой =====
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

-- ===== 3.6.6: блоки СБ и OBC =====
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

-- ===== 3.6.7: блоки L.H — СБ =====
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
  if w ~ 'O\.L\.[A-Z]|(^|-)L\.[KSH]-' then return w; end if;
  return regexp_replace(m[2], '-\d+$', '');
end $$;
revoke execute on function public.blk_core(text) from anon, public;
grant execute on function public.blk_core(text) to authenticated;
