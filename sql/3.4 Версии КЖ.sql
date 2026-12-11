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
