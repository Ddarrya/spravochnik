-- =====================================================================
-- Справочник проектов 3.3.0 — раздел «Контроль перемещения ЦФДЭ → ОКЦ»
-- Выполнить один раз: Supabase → SQL Editor → New query → вставить всё → Run.
-- Повторный запуск безопасен: таблицы и данные не удаляются, функции обновляются.
-- Справочник (projects / blocks / items) не меняется — только читается.
-- =====================================================================

-- Индексы справочника для поиска блока из отчёта ФЦ
create index if not exists blocks_uid on public.blocks (uid);
create index if not exists blocks_uname on public.blocks (uname);
create index if not exists blocks_name on public.blocks (name);

-- ---------- Нормализация номеров ----------
-- Заглавные, похожие русские буквы → латиница, без пробелов, все тире → «-»: «Pnu-13А +33820» → «PNU-13A+33820»
create or replace function public.ctl_norm(t text) returns text
language sql immutable set search_path = '' as $$
  select upper(regexp_replace(
    translate(coalesce(t, ''), 'АВЕКМНОРСТХУЁавекмнорстхуё–—−‐‑', 'ABEKMHOPCTXYEabekmhopctxye-----'),
    '\s+', '', 'g'))
$$;
-- Ключ марки для сравнения: «PNU-13A» и «PNU13A» — одна марка
create or replace function public.ctl_mkey(m text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(public.ctl_norm(m), '^([A-Z]+)-([0-9])', '\1\2')
$$;
-- Марки, которые проходят через перемещение ЦФДЭ → ОКЦ / СГП
create or replace function public.ctl_tracked(mkey text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(mkey, '') ~ '^(PNC|PNU|PVT)'
$$;
-- Склад-получатель: ОКЦ / СГП / другое
create or replace function public.ctl_dest(t text) returns text
language sql immutable set search_path = '' as $$
  select case when public.ctl_norm(t) ~ '(OKЦ|ОКЦ|OKC|OKTS)' then 'ОКЦ'
              when public.ctl_norm(t) ~ '(CГП|СГП|CGP|SGP)' then 'СГП'
              when btrim(coalesce(t, '')) = '' then 'не указан' else btrim(t) end
$$;
-- Список марок из ПНС / ВСП / НПК блока: «PNU-13A, PNC-06.2A», «2×PNU-13A», «PNU-13A (2 шт)»
create or replace function public.ctl_split_marks(t text) returns table (mark text, n int)
language sql immutable set search_path = '' as $$
  with p as (select btrim(x) as s from regexp_split_to_table(coalesce(t, ''), '[,;\n]+') as x),
  q as (
    select coalesce(substring(s from '^(\d+)\s*(?:[xXхХ×*]|шт\.?)\s*'),
                    substring(s from '(?:\s[xXхХ]|[×*])\s*(\d+)$'),
                    substring(s from '\((\d+)\s*шт\.?\)'), '1')::int as n,
           btrim(regexp_replace(regexp_replace(regexp_replace(s,
             '^\d+\s*(?:[xXхХ×*]|шт\.?)\s*', ''), '(?:\s[xXхХ]|[×*])\s*\d+$', ''), '\s*\(\d+\s*шт\.?\)', '')) as m
    from p where s <> '' and s <> '0' and s <> '-')
  select m, n from q where m <> '' and m <> '0' and m <> '-'
$$;

-- ---------- Таблицы ----------
-- Оперучёт ЦФДЭ, лист «Выпуск»: одна строка = одно изделие
create table if not exists public.ctl_release (
  id bigint generated always as identity primary key,
  day date not null,                                  -- Дата формования
  shift text not null default '', span text not null default '', master text not null default '',
  uid_raw text not null default '',                   -- Формованное изделие, как в файле
  uid text not null default '', mark text not null default '', mkey text not null default '', serial text not null default '',
  nomen text not null default '', qty numeric, area text not null default '', kind text not null default '',
  konstr text not null default '', note text not null default '', otk text not null default '', accepted text not null default '',
  cipher text not null default '', act text not null default '', defect text not null default '',
  src_file text not null default '', src_row int,
  loaded_at text not null default '', loaded_by text not null default '', loaded_email text not null default ''
);
create index if not exists ctl_release_day on public.ctl_release (day);
create index if not exists ctl_release_uid on public.ctl_release (uid);

-- Оперучёт ЦФДЭ, лист «Перемещение»
create table if not exists public.ctl_move (
  id bigint generated always as identity primary key,
  day date not null,
  master text not null default '', dest text not null default '',
  uid_raw text not null default '', uid text not null default '', mark text not null default '', mkey text not null default '', serial text not null default '',
  nomen text not null default '', qty numeric, matched text not null default '',
  src_file text not null default '', src_row int,
  loaded_at text not null default '', loaded_by text not null default '', loaded_email text not null default ''
);
create index if not exists ctl_move_day on public.ctl_move (day);
create index if not exists ctl_move_uid on public.ctl_move (uid);

-- Отчёт о вышедших блоках ФЦ: одна строка = один блок
create table if not exists public.ctl_fc (
  id bigint generated always as identity primary key,
  day date not null,
  raw text not null default '',                       -- вся строка файла
  uid text not null default '', uname text not null default '', name text not null default '',
  project text not null default '', section text not null default '', floor text not null default '', pos text not null default '',
  note text not null default '',
  src_file text not null default '', src_row int,
  loaded_at text not null default '', loaded_by text not null default '', loaded_email text not null default ''
);
create index if not exists ctl_fc_day on public.ctl_fc (day);

-- Брак (ручные записи ПДО)
create table if not exists public.ctl_defect (
  id bigint generated always as identity primary key,
  uid text not null, mark text not null default '', mkey text not null default '',
  place text not null default 'ЦФДЭ' check (place in ('ЦФДЭ', 'ОКЦ')),
  day date, reason text not null default '', note text not null default '',
  who text not null default '', email text not null default '', at text not null default '',
  removed boolean not null default false, removed_who text not null default '', removed_at text not null default ''
);
create index if not exists ctl_defect_uid on public.ctl_defect (uid);

-- Исправления номеров (ручные записи ПДО): строки с wrong_uid считаются как right_uid
create table if not exists public.ctl_fix (
  id bigint generated always as identity primary key,
  wrong_uid text not null, right_uid text not null,
  scope text not null default 'всё' check (scope in ('выпуск', 'перемещение', 'всё')),
  note text not null default '',
  who text not null default '', email text not null default '', at text not null default '',
  removed boolean not null default false, removed_who text not null default '', removed_at text not null default ''
);
create index if not exists ctl_fix_wrong on public.ctl_fix (wrong_uid);

-- Журнал раздела: загрузки, брак, исправления
create table if not exists public.ctl_log (
  id bigint generated always as identity primary key,
  at text not null default '', who text not null default '', email text not null default '',
  action text not null default '', details text not null default ''
);

-- ---------- Доступ ----------
do $$
declare t text;
begin
  foreach t in array array['ctl_release', 'ctl_move', 'ctl_fc', 'ctl_defect', 'ctl_fix', 'ctl_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_ins', t);
    execute format('drop policy if exists %I on public.%I', t || '_upd', t);
    execute format('drop policy if exists %I on public.%I', t || '_del', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.is_editor()))', t || '_ins', t);
    if t <> 'ctl_log' then
      execute format('create policy %I on public.%I for update to authenticated using ((select public.is_editor())) with check ((select public.is_editor()))', t || '_upd', t);
      execute format('create policy %I on public.%I for delete to authenticated using ((select public.is_editor()))', t || '_del', t);
    end if;
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
grant select, insert, update, delete on public.ctl_release, public.ctl_move, public.ctl_fc, public.ctl_defect, public.ctl_fix to authenticated;
grant select, insert on public.ctl_log to authenticated;

-- ---------- Представления: номера с учётом исправлений, блоки ФЦ со ссылкой на справочник ----------
drop view if exists public.ctl_release_v, public.ctl_move_v, public.ctl_fc_v cascade;
create view public.ctl_release_v with (security_invoker = true) as
  select r.*, q.fuid, split_part(q.fuid, '+', 1) as fmark, public.ctl_mkey(split_part(q.fuid, '+', 1)) as fmkey, split_part(q.fuid, '+', 2) as fserial
  from public.ctl_release r
  cross join lateral (select coalesce((select x.right_uid from public.ctl_fix x where not x.removed and x.wrong_uid = r.uid
                                        and x.scope in ('выпуск', 'всё') order by x.id desc limit 1), r.uid) as fuid) q;
create view public.ctl_move_v with (security_invoker = true) as
  select m.*, q.fuid, split_part(q.fuid, '+', 1) as fmark, public.ctl_mkey(split_part(q.fuid, '+', 1)) as fmkey, split_part(q.fuid, '+', 2) as fserial,
         public.ctl_dest(m.dest) as dkind
  from public.ctl_move m
  cross join lateral (select coalesce((select x.right_uid from public.ctl_fix x where not x.removed and x.wrong_uid = m.uid
                                        and x.scope in ('перемещение', 'всё') order by x.id desc limit 1), m.uid) as fuid) q;
-- Блок ФЦ → строка справочника: по уникальному номеру, иначе по уникальному наименованию,
-- иначе по наименованию блока, если такое наименование в справочнике одно
create view public.ctl_fc_v with (security_invoker = true) as
  select f.*, b.id as block_id, b.project_key, b.section as b_section, b.floor as b_floor, b.pos as b_pos,
         b.name as b_name, b.uid as b_uid, b.pns, b.vsp, b.npk, coalesce(b.how, '') as how
  from public.ctl_fc f
  left join lateral (
    select * from (
      select z.id, z.project_key, z.section, z.floor, z.pos, z.name, z.uid, z.pns, z.vsp, z.npk, 1 as pr, 'уникальный номер' as how
        from public.blocks z where f.uid <> '' and z.uid = f.uid
      union all
      select z.id, z.project_key, z.section, z.floor, z.pos, z.name, z.uid, z.pns, z.vsp, z.npk, 2, 'уникальное наименование'
        from public.blocks z where f.uname <> '' and z.uname = f.uname
      union all
      select z.id, z.project_key, z.section, z.floor, z.pos, z.name, z.uid, z.pns, z.vsp, z.npk, 3, 'наименование'
        from public.blocks z where f.name <> '' and z.name = f.name and (select count(*) from public.blocks y where y.name = f.name) = 1
    ) c order by pr, id limit 1) b on true;

-- ---------- Общие наборы для отчётов ----------
create or replace function public.ctl_ref_day() returns date
language sql stable set search_path = '' as $$
  select coalesce(greatest((select max(day) from public.ctl_release), (select max(day) from public.ctl_move)),
                  ((now() at time zone 'UTC') + interval '5 hours')::date)
$$;

-- Выпущено: каждый номер один раз (дубли в выпуске не задваивают)
create or replace function public.ctl_r() returns table (uid text, day date, mark text, mkey text, area text, defect boolean)
language sql stable set search_path = '' as $$
  select fuid, min(day), min(fmark), min(fmkey), min(area), bool_or(defect <> '')
  from public.ctl_release_v where fuid <> '' group by fuid
$$;
-- Перемещено: каждый номер один раз (последний склад-получатель)
create or replace function public.ctl_m() returns table (uid text, day date, mark text, mkey text, dest text)
language sql stable set search_path = '' as $$
  select distinct on (fuid) fuid, day, fmark, fmkey, dkind
  from public.ctl_move_v where fuid <> '' order by fuid, day desc, id desc
$$;
-- Брак: ручные записи + столбец «Брак» в выпуске
create or replace function public.ctl_def() returns table (uid text, place text, mkey text)
language sql stable set search_path = '' as $$
  select distinct on (uid) uid, place, mkey from (
    select d.uid, d.place, d.mkey, d.id from public.ctl_defect d where not d.removed
    union all
    select r.uid, 'ЦФДЭ', r.mkey, 0 from public.ctl_r() r where r.defect
  ) q order by uid, id desc
$$;
-- Ушло в вышедшие блоки (по составу блока из справочника), по маркам
create or replace function public.ctl_used() returns table (mkey text, mark text, n bigint)
language sql stable set search_path = '' as $$
  with fcb as (select distinct on (block_id) block_id, pns, vsp, npk from public.ctl_fc_v where block_id is not null order by block_id, day)
  select public.ctl_mkey(s.mark), min(public.ctl_norm(s.mark)), sum(s.n)
  from fcb, lateral (select * from public.ctl_split_marks(fcb.pns) union all select * from public.ctl_split_marks(fcb.vsp)
                     union all select * from public.ctl_split_marks(fcb.npk)) s
  group by 1
$$;
-- Склад ЦФДЭ поштучно: выпущено, не перемещено, не брак
create or replace function public.ctl_cfde_items() returns table (uid text, mark text, mkey text, day date, area text, age int)
language sql stable set search_path = '' as $$
  with ref as (select public.ctl_ref_day() as d), m as (select uid from public.ctl_m()), df as (select uid from public.ctl_def())
  select r.uid, r.mark, r.mkey, r.day, r.area, ((select d from ref) - r.day)::int
  from public.ctl_r() r
  left join m on m.uid = r.uid left join df on df.uid = r.uid
  where m.uid is null and df.uid is null
$$;
-- Склад ОКЦ по маркам: получено − ушло в вышедшие блоки − брак ОКЦ
create or replace function public.ctl_okc_marks() returns table (mkey text, mark text, received bigint, used bigint, defect bigint, stock bigint)
language sql stable set search_path = '' as $$
  with rc as (select m.mkey, min(m.mark) as mark, count(*) as n from public.ctl_m() m where m.dest = 'ОКЦ' group by m.mkey),
  us as (select * from public.ctl_used()),
  df as (select d.mkey, count(*) as n from public.ctl_def() d where d.place = 'ОКЦ' group by d.mkey),
  k as (select rc.mkey from rc union select us.mkey from us union select df.mkey from df)
  select k.mkey, coalesce(rc.mark, us.mark, k.mkey), coalesce(rc.n, 0), coalesce(us.n, 0), coalesce(df.n, 0),
         coalesce(rc.n, 0) - coalesce(us.n, 0) - coalesce(df.n, 0)
  from k left join rc on rc.mkey = k.mkey left join us on us.mkey = k.mkey left join df on df.mkey = k.mkey
$$;

-- ---------- Отчёт 1. Ошибки учёта ----------
create or replace function public.ctl_errors() returns jsonb
language sql stable set search_path = '' as $$
  with ref as (select public.ctl_ref_day() as d),
  r as (select r.*, split_part(r.uid, '+', 2) as serial from public.ctl_r() r),
  m as (select * from public.ctl_m()),
  d as (select * from public.ctl_def()),
  nr as (
    select mv.id, mv.day, mv.master, mv.dest, mv.uid_raw, mv.fuid, mv.fmkey, mv.fserial
    from public.ctl_move_v mv
    where mv.fuid <> '' and not exists (select 1 from r where r.uid = mv.fuid)),
  nrs as (
    select nr.id, coalesce(jsonb_agg(jsonb_build_object('uid', c.uid, 'day', c.day, 'moved', c.moved, 'why', c.why)
                                     order by c.moved, c.day desc) filter (where c.uid is not null), '[]'::jsonb) as sug
    from nr left join lateral (
      select r.uid, r.day, exists (select 1 from m where m.uid = r.uid) as moved,
             case when r.serial = nr.fserial then 'тот же номер, другая марка' else 'та же марка, одна цифра номера другая' end as why
      from r
      where nr.fserial <> '' and (
            (r.serial = nr.fserial and r.mkey <> nr.fmkey)
         or (r.mkey = nr.fmkey and length(r.serial) = length(nr.fserial) and r.serial <> nr.fserial
             and (select count(*) from generate_series(1, length(nr.fserial)) i where substr(r.serial, i, 1) <> substr(nr.fserial, i, 1)) = 1))
      order by 3, 2 desc limit 3) c on true
    group by nr.id)
  select jsonb_build_object(
    'ref', (select d from ref),
    'movedNoRelease', coalesce((select jsonb_agg(jsonb_build_object('id', nr.id, 'day', nr.day, 'master', nr.master, 'dest', nr.dest,
        'raw', nr.uid_raw, 'uid', nr.fuid, 'sug', nrs.sug) order by nr.day, nr.fuid) from nr join nrs using (id)), '[]'::jsonb),
    'dupRelease', coalesce((select jsonb_agg(x order by x ->> 'uid') from (
        select jsonb_build_object('uid', fuid, 'n', count(*), 'rows', jsonb_agg(jsonb_build_object('day', day, 'shift', shift, 'span', span,
          'area', area, 'raw', uid_raw, 'row', src_row) order by day, id)) as x
        from public.ctl_release_v where fuid <> '' group by fuid having count(*) > 1) q), '[]'::jsonb),
    'dupMove', coalesce((select jsonb_agg(x order by x ->> 'uid') from (
        select jsonb_build_object('uid', fuid, 'n', count(*), 'rows', jsonb_agg(jsonb_build_object('day', day, 'master', master,
          'dest', dest, 'raw', uid_raw, 'row', src_row) order by day, id)) as x
        from public.ctl_move_v where fuid <> '' group by fuid having count(*) > 1) q), '[]'::jsonb),
    'notMoved', coalesce((select jsonb_agg(jsonb_build_object('uid', r.uid, 'day', r.day, 'area', r.area, 'age', (select d from ref) - r.day)
        order by r.day, r.uid) from r
        where public.ctl_tracked(r.mkey) and r.day < (select d from ref) - 1
          and not exists (select 1 from m where m.uid = r.uid) and not exists (select 1 from d where d.uid = r.uid)), '[]'::jsonb),
    'moveBeforeRelease', coalesce((select jsonb_agg(jsonb_build_object('uid', m.uid, 'moved', m.day, 'released', r.day) order by m.day)
        from m join r on r.uid = m.uid where m.day < r.day), '[]'::jsonb),
    'badFormat', coalesce((select jsonb_agg(x) from (
        select jsonb_build_object('src', 'Выпуск', 'day', day, 'raw', uid_raw, 'row', src_row) as x from public.ctl_release_v
          where fuid !~ '^[A-Z]{2,4}-?[0-9][0-9A-Z.\-/]*\+[0-9]{3,}$'
        union all
        select jsonb_build_object('src', 'Перемещение', 'day', day, 'raw', uid_raw, 'row', src_row) from public.ctl_move_v
          where fuid !~ '^[A-Z]{2,4}-?[0-9][0-9A-Z.\-/]*\+[0-9]{3,}$') q), '[]'::jsonb),
    'lowercase', (select count(*) from public.ctl_release where uid_raw ~ '[a-zа-яё]')
               + (select count(*) from public.ctl_move where uid_raw ~ '[a-zа-яё]'),
    'fcUnmatched', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'raw', raw, 'uid', uid, 'name', name, 'row', src_row) order by day, id)
        from public.ctl_fc_v where block_id is null), '[]'::jsonb)
  )
$$;

-- ---------- Отчёт 2. Склад ЦФДЭ = выпущено − перемещено − брак ----------
create or replace function public.ctl_stock_cfde() returns jsonb
language sql stable set search_path = '' as $$
  with r as (select * from public.ctl_r()),
  m as (select * from public.ctl_m()),
  d as (select * from public.ctl_def()),
  it as (select * from public.ctl_cfde_items()),
  k as (
    select r.mkey, min(r.mark) as mark, count(*) as released,
           count(*) filter (where m.dest = 'ОКЦ') as okc, count(*) filter (where m.dest = 'СГП') as sgp,
           count(*) filter (where m.uid is not null and m.dest not in ('ОКЦ', 'СГП')) as other,
           count(*) filter (where m.uid is null and d.uid is not null) as defect
    from r left join m on m.uid = r.uid left join d on d.uid = r.uid
    group by r.mkey)
  select jsonb_build_object('ref', public.ctl_ref_day(), 'marks', coalesce((select jsonb_agg(jsonb_build_object(
      'mark', k.mark, 'mkey', k.mkey, 'tracked', public.ctl_tracked(k.mkey), 'released', k.released, 'okc', k.okc, 'sgp', k.sgp,
      'other', k.other, 'defect', k.defect, 'stock', k.released - k.okc - k.sgp - k.other - k.defect,
      'items', coalesce((select jsonb_agg(jsonb_build_object('uid', it.uid, 'day', it.day, 'area', it.area, 'age', it.age) order by it.day, it.uid)
                         from it where it.mkey = k.mkey), '[]'::jsonb)) order by k.mark) from k), '[]'::jsonb))
$$;

-- ---------- Отчёт 3. Склад ОКЦ = получено − ушло в вышедшие блоки − брак ----------
create or replace function public.ctl_stock_okc() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ref', public.ctl_ref_day(),
    'blocks', (select count(distinct block_id) from public.ctl_fc_v where block_id is not null),
    'fcRows', (select count(*) from public.ctl_fc),
    'unmatched', (select count(*) from public.ctl_fc_v where block_id is null),
    'marks', coalesce((select jsonb_agg(jsonb_build_object('mark', o.mark, 'mkey', o.mkey, 'tracked', public.ctl_tracked(o.mkey),
        'received', o.received, 'used', o.used, 'defect', o.defect, 'stock', o.stock) order by o.mark) from public.ctl_okc_marks() o), '[]'::jsonb))
$$;

-- ---------- Отчёт 4. Нехватка: блок → изделие → причина ----------
-- Блоки секции (этажи f1…f2), ещё не вышедшие по отчёту ФЦ. Изделия раздаются по порядку этаж → расположение:
-- сначала из склада ОКЦ, потом со склада ЦФДЭ (давно лежит / только что выпущено); чего не хватило — брак или не изготовлено.
create or replace function public.ctl_shortage(k text, sec text, f1 int default null, f2 int default null) returns jsonb
language sql stable set search_path = '' as $$
  with fcb as (select distinct block_id from public.ctl_fc_v where block_id is not null),
  ball as (
    select b.*, case when b.floor ~ '^\d+$' then b.floor::int else 999 end as fk
    from public.blocks b where b.project_key = k and b.section = sec),
  bl as (
    select * from ball
    where (f1 is null or fk >= f1) and (f2 is null or fk <= f2)
      and not exists (select 1 from fcb where fcb.block_id = ball.id)),
  dem as (
    select bl.id, bl.floor, bl.pos, bl.name, bl.uid, bl.fk, s.field, public.ctl_norm(s.mark) as mark, public.ctl_mkey(s.mark) as mkey, s.o, g.i
    from bl,
    lateral (select 'ПНС' as field, x.mark, x.n, x.o from public.ctl_split_marks(bl.pns) with ordinality as x(mark, n, o)
             union all select 'ВСП', x.mark, x.n, 100 + x.o from public.ctl_split_marks(bl.vsp) with ordinality as x(mark, n, o)
             union all select 'НПК', x.mark, x.n, 200 + x.o from public.ctl_split_marks(bl.npk) with ordinality as x(mark, n, o)) s,
    lateral generate_series(1, greatest(s.n, 1)) as g(i)),
  dn as (select dem.*, row_number() over (partition by mkey order by fk, pos, id, o, i) as rn from dem),
  okc as (select mkey, greatest(stock, 0) as n from public.ctl_okc_marks()),
  cf as (select mkey, count(*) filter (where age > 1) as old, count(*) filter (where age <= 1) as fresh from public.ctl_cfde_items() group by mkey),
  df as (select mkey, count(*) as n from public.ctl_def() group by mkey),
  st as (
    select dn.*, coalesce(okc.n, 0) as okc, coalesce(cf.old, 0) as old, coalesce(cf.fresh, 0) as fresh, coalesce(df.n, 0) as dfn,
      case when not public.ctl_tracked(dn.mkey) then 'не отслеживается'
           when dn.rn <= coalesce(okc.n, 0) then 'есть на ОКЦ'
           when dn.rn <= coalesce(okc.n, 0) + coalesce(cf.old, 0) then 'на складе ЦФДЭ — не отправлено'
           when dn.rn <= coalesce(okc.n, 0) + coalesce(cf.old, 0) + coalesce(cf.fresh, 0) then 'выпущено, ждёт отправки'
           when coalesce(df.n, 0) > 0 then 'брак — нужна замена'
           else 'не изготовлено' end as status
    from dn left join okc on okc.mkey = dn.mkey left join cf on cf.mkey = dn.mkey left join df on df.mkey = dn.mkey)
  select jsonb_build_object(
    'ref', public.ctl_ref_day(),
    'total', (select count(*) from ball where (f1 is null or fk >= f1) and (f2 is null or fk <= f2)),
    'released', (select count(*) from ball where (f1 is null or fk >= f1) and (f2 is null or fk <= f2) and exists (select 1 from fcb where fcb.block_id = ball.id)),
    'waiting', (select count(*) from bl),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('floor', floor, 'pos', pos, 'name', name, 'uid', uid, 'field', field, 'mark', mark, 'status', status)
        order by fk, pos, id, o, i) from st), '[]'::jsonb),
    'marks', coalesce((select jsonb_agg(jsonb_build_object('mark', mark, 'tracked', public.ctl_tracked(mkey), 'need', need, 'okc', okc, 'old', old, 'fresh', fresh,
        'defect', dfn, 'short', case when public.ctl_tracked(mkey) then greatest(need - okc - old - fresh, 0) else 0 end) order by mark)
        from (select mkey, min(mark) as mark, count(*) as need, max(okc) as okc, max(old) as old, max(fresh) as fresh, max(dfn) as dfn from st group by mkey) q), '[]'::jsonb)
  )
$$;

-- ---------- Загрузка файла: повторная загрузка дня заменяет этот день ----------
-- p = {kind: 'release' | 'move' | 'fc', file, who, rows: [{day: 'ГГГГ-ММ-ДД', ...поля...}]}
create or replace function public.ctl_load(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
#variable_conflict use_variable
declare
  kind text := coalesce(p ->> 'kind', '');
  f text := btrim(coalesce(p ->> 'file', ''));
  em text := public.my_email();
  who text := coalesce(nullif(btrim(coalesce(p ->> 'who', '')), ''), public.my_email());
  at text := public.now_kz();
  days date[]; nd int := 0; ni int := 0;
  num constant text := '^\s*-?\d+([.,]\d+)?\s*$';
begin
  if not public.is_editor() then raise exception 'Нет прав на загрузку. Попросите администратора дать вам роль «редактор».'; end if;
  if kind not in ('release', 'move', 'fc') then raise exception 'Неизвестный вид файла: %', kind; end if;
  select array_agg(distinct (r ->> 'day')::date) into days
  from jsonb_array_elements(coalesce(p -> 'rows', '[]'::jsonb)) r where coalesce(r ->> 'day', '') <> '';
  if days is null then raise exception 'В файле нет строк с датой.'; end if;

  if kind = 'release' then
    delete from public.ctl_release where day = any (days);
    get diagnostics nd = row_count;
    insert into public.ctl_release (day, shift, span, master, uid_raw, uid, mark, mkey, serial, nomen, qty, area, kind, konstr, note, otk,
                                    accepted, cipher, act, defect, src_file, src_row, loaded_at, loaded_by, loaded_email)
    select (r ->> 'day')::date, coalesce(r ->> 'shift', ''), coalesce(r ->> 'span', ''), coalesce(r ->> 'master', ''),
           coalesce(r ->> 'uid', ''), u.uid, split_part(u.uid, '+', 1), public.ctl_mkey(split_part(u.uid, '+', 1)), split_part(u.uid, '+', 2),
           coalesce(r ->> 'nomen', ''), case when r ->> 'qty' ~ num then replace(btrim(r ->> 'qty'), ',', '.')::numeric end,
           coalesce(r ->> 'area', ''), coalesce(r ->> 'kind', ''), coalesce(r ->> 'konstr', ''), coalesce(r ->> 'note', ''), coalesce(r ->> 'otk', ''),
           coalesce(r ->> 'accepted', ''), coalesce(r ->> 'cipher', ''), coalesce(r ->> 'act', ''), btrim(coalesce(r ->> 'defect', '')),
           f, nullif(r ->> 'row', '')::int, at, who, em
    from jsonb_array_elements(p -> 'rows') r, lateral (select public.ctl_norm(r ->> 'uid') as uid) u
    where coalesce(r ->> 'day', '') <> '';
    get diagnostics ni = row_count;
  elsif kind = 'move' then
    delete from public.ctl_move where day = any (days);
    get diagnostics nd = row_count;
    insert into public.ctl_move (day, master, dest, uid_raw, uid, mark, mkey, serial, nomen, qty, matched, src_file, src_row, loaded_at, loaded_by, loaded_email)
    select (r ->> 'day')::date, coalesce(r ->> 'master', ''), coalesce(r ->> 'dest', ''),
           coalesce(r ->> 'uid', ''), u.uid, split_part(u.uid, '+', 1), public.ctl_mkey(split_part(u.uid, '+', 1)), split_part(u.uid, '+', 2),
           coalesce(r ->> 'nomen', ''), case when r ->> 'qty' ~ num then replace(btrim(r ->> 'qty'), ',', '.')::numeric end,
           coalesce(r ->> 'matched', ''), f, nullif(r ->> 'row', '')::int, at, who, em
    from jsonb_array_elements(p -> 'rows') r, lateral (select public.ctl_norm(r ->> 'uid') as uid) u
    where coalesce(r ->> 'day', '') <> '';
    get diagnostics ni = row_count;
  else
    delete from public.ctl_fc where day = any (days);
    get diagnostics nd = row_count;
    insert into public.ctl_fc (day, raw, uid, uname, name, project, section, floor, pos, note, src_file, src_row, loaded_at, loaded_by, loaded_email)
    select (r ->> 'day')::date, coalesce(r ->> 'raw', ''),
           coalesce(nullif(upper(btrim(coalesce(r ->> 'uid', ''))), ''),
                    substring(upper(coalesce(r ->> 'raw', '')) from '(?:^|[^0-9A-Z.])([0-9A-Z]{1,4}\.[0-9A-Z]{1,4}\.[0-9A-Z]{1,4}\.[0-9]{2}\.[0-9]{2})(?:$|[^0-9.])'), ''),
           btrim(coalesce(r ->> 'uname', '')), btrim(coalesce(r ->> 'name', '')),
           coalesce(r ->> 'project', ''), coalesce(r ->> 'section', ''), coalesce(r ->> 'floor', ''), coalesce(r ->> 'pos', ''), coalesce(r ->> 'note', ''),
           f, nullif(r ->> 'row', '')::int, at, who, em
    from jsonb_array_elements(p -> 'rows') r
    where coalesce(r ->> 'day', '') <> '';
    get diagnostics ni = row_count;
  end if;

  insert into public.ctl_log (at, who, email, action, details)
  values (at, who, em, 'Загрузка: ' || case kind when 'release' then 'Выпуск ЦФДЭ' when 'move' then 'Перемещение' else 'Блоки ФЦ' end,
          format('«%s»: дни %s; заменено строк %s, загружено %s', f,
                 (select string_agg(to_char(d, 'DD.MM.YYYY'), ', ' order by d) from unnest(days) d), nd, ni));
  return jsonb_build_object('days', to_jsonb(days), 'deleted', nd, 'inserted', ni, 'at', at);
end $$;

-- ---------- Брак и исправления номеров (с журналом) ----------
-- p = {uid, place: 'ЦФДЭ' | 'ОКЦ', day, reason, note, who}
create or replace function public.ctl_defect_add(p jsonb) returns bigint
language plpgsql set search_path = '' as $$
#variable_conflict use_variable
declare u text := public.ctl_norm(p ->> 'uid'); pl text := coalesce(nullif(p ->> 'place', ''), 'ЦФДЭ');
  who text := coalesce(nullif(btrim(coalesce(p ->> 'who', '')), ''), public.my_email()); at text := public.now_kz(); nid bigint;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение. Нужна роль «редактор».'; end if;
  if u = '' then raise exception 'Не указан уникальный номер изделия.'; end if;
  if pl not in ('ЦФДЭ', 'ОКЦ') then raise exception 'Место: ЦФДЭ или ОКЦ.'; end if;
  insert into public.ctl_defect (uid, mark, mkey, place, day, reason, note, who, email, at)
  values (u, split_part(u, '+', 1), public.ctl_mkey(split_part(u, '+', 1)), pl, nullif(p ->> 'day', '')::date,
          btrim(coalesce(p ->> 'reason', '')), btrim(coalesce(p ->> 'note', '')), who, public.my_email(), at)
  returning id into nid;
  insert into public.ctl_log (at, who, email, action, details)
  values (at, who, public.my_email(), 'Брак: добавлен', format('%s, %s%s%s', u, pl,
          coalesce(', ' || to_char(nullif(p ->> 'day', '')::date, 'DD.MM.YYYY'), ''), case when btrim(coalesce(p ->> 'reason', '')) <> '' then ', ' || btrim(p ->> 'reason') else '' end));
  return nid;
end $$;

-- p = {wrong, right, scope: 'выпуск' | 'перемещение' | 'всё', note, who}
create or replace function public.ctl_fix_add(p jsonb) returns bigint
language plpgsql set search_path = '' as $$
#variable_conflict use_variable
declare w text := public.ctl_norm(p ->> 'wrong'); r text := public.ctl_norm(p ->> 'right');
  sc text := coalesce(nullif(p ->> 'scope', ''), 'всё');
  who text := coalesce(nullif(btrim(coalesce(p ->> 'who', '')), ''), public.my_email()); at text := public.now_kz(); nid bigint;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение. Нужна роль «редактор».'; end if;
  if w = '' or r = '' then raise exception 'Укажите неверный и верный номер.'; end if;
  if w = r then raise exception 'Номера совпадают — исправлять нечего.'; end if;
  if sc not in ('выпуск', 'перемещение', 'всё') then raise exception 'Где исправлять: выпуск, перемещение или всё.'; end if;
  update public.ctl_fix set removed = true, removed_who = who, removed_at = at where not removed and wrong_uid = w and scope = sc;
  insert into public.ctl_fix (wrong_uid, right_uid, scope, note, who, email, at)
  values (w, r, sc, btrim(coalesce(p ->> 'note', '')), who, public.my_email(), at) returning id into nid;
  insert into public.ctl_log (at, who, email, action, details)
  values (at, who, public.my_email(), 'Исправление номера', format('%s → %s (%s)%s', w, r, sc,
          case when btrim(coalesce(p ->> 'note', '')) <> '' then ': ' || btrim(p ->> 'note') else '' end));
  return nid;
end $$;

-- Отменить запись брака или исправления (запись остаётся в базе с пометкой, в журнал — кто и когда)
create or replace function public.ctl_remove(what text, rid bigint, who text default '') returns boolean
language plpgsql set search_path = '' as $$
#variable_conflict use_variable
declare at text := public.now_kz(); d text;
begin
  if not public.is_editor() then raise exception 'Нет прав на изменение. Нужна роль «редактор».'; end if;
  who := coalesce(nullif(btrim(coalesce(who, '')), ''), public.my_email());
  if what = 'defect' then
    update public.ctl_defect set removed = true, removed_who = who, removed_at = at where id = rid and not removed
      returning uid || ', ' || place into d;
  elsif what = 'fix' then
    update public.ctl_fix set removed = true, removed_who = who, removed_at = at where id = rid and not removed
      returning wrong_uid || ' → ' || right_uid into d;
  else raise exception 'Неизвестная запись: %', what; end if;
  if d is null then return false; end if;
  insert into public.ctl_log (at, who, email, action, details)
  values (at, who, public.my_email(), case what when 'defect' then 'Брак: отменён' else 'Исправление: отменено' end, d);
  return true;
end $$;

-- Что загружено (по дням), брак, исправления, журнал
create or replace function public.ctl_lists() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'release', coalesce((select jsonb_agg(x order by x ->> 'day' desc) from (select jsonb_build_object('day', day, 'n', count(*), 'file', max(src_file),
        'at', max(loaded_at), 'by', max(loaded_by)) as x from public.ctl_release group by day) q), '[]'::jsonb),
    'move', coalesce((select jsonb_agg(x order by x ->> 'day' desc) from (select jsonb_build_object('day', day, 'n', count(*), 'file', max(src_file),
        'at', max(loaded_at), 'by', max(loaded_by)) as x from public.ctl_move group by day) q), '[]'::jsonb),
    'fc', coalesce((select jsonb_agg(x order by x ->> 'day' desc) from (select jsonb_build_object('day', day, 'n', count(*), 'file', max(src_file),
        'at', max(loaded_at), 'by', max(loaded_by)) as x from public.ctl_fc group by day) q), '[]'::jsonb),
    'defects', coalesce((select jsonb_agg(to_jsonb(d) order by d.removed, d.id desc) from public.ctl_defect d), '[]'::jsonb),
    'fixes', coalesce((select jsonb_agg(to_jsonb(f) order by f.removed, f.id desc) from public.ctl_fix f), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(to_jsonb(l) order by l.id desc) from (select * from public.ctl_log order by id desc limit 300) l), '[]'::jsonb),
    'ref', public.ctl_ref_day()
  )
$$;

-- Проекты и секции для отчёта «Нехватка»
create or replace function public.ctl_sections() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('key', q.project_key, 'name', p.name, 'section', q.section, 'blocks', q.n) order by p.name, q.section), '[]'::jsonb)
  from (select project_key, section, count(*) as n from public.blocks group by project_key, section) q
  left join public.projects p on p.key = q.project_key
$$;

do $$
declare f text;
begin
  foreach f in array array['ctl_norm(text)', 'ctl_mkey(text)', 'ctl_tracked(text)', 'ctl_dest(text)', 'ctl_split_marks(text)', 'ctl_ref_day()',
    'ctl_r()', 'ctl_m()', 'ctl_def()', 'ctl_used()', 'ctl_cfde_items()', 'ctl_okc_marks()', 'ctl_errors()', 'ctl_stock_cfde()', 'ctl_stock_okc()',
    'ctl_shortage(text, text, int, int)', 'ctl_load(jsonb)', 'ctl_defect_add(jsonb)', 'ctl_fix_add(jsonb)', 'ctl_remove(text, bigint, text)',
    'ctl_lists()', 'ctl_sections()'] loop
    execute format('revoke execute on function public.%s from anon, public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
grant select on public.ctl_release_v, public.ctl_move_v, public.ctl_fc_v to authenticated;
revoke all on public.ctl_release_v, public.ctl_move_v, public.ctl_fc_v from anon;

analyze public.blocks;
