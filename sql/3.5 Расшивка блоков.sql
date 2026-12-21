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
