/* =====================================================================
   Справочник проектов — связь с базой Supabase и вход через Google (версия 3.0)
   Здесь всё, что в Google-версии делал Code.gs. Логика разбора альбомов — в app.js, без изменений.
   3.3.0: раздел «Перемещение ЦФДЭ → ОКЦ» — файл kontrol.js (загружается после app.js), команда gas('ctl', …).
   3.4.0: версии КЖ секции (таблица kzh_versions, SQL «Версии КЖ 3.4.sql»): getSectionRows, getVersions, versionNote;
          saveAlbum передаёт версию (что выдано, памятка, изменения) и ручные правки, заменяемые принятыми изменениями.
   3.5.0: «Блоки (расшивка)» — файл blocks.js (загружается после kontrol.js), таблица block_kits, SQL «3.5 Расшивка блоков.sql»:
          getBlockKits, saveBlockKits, deleteBlockKit. Исправлено: saveAlbum теперь передаёт restoredDels.
   3.6.0: навигация «секция → этаж → блок» и карточка блока — файл nav.js (загружается после blocks.js);
          getKitStats (SQL «3.6 Навигация по блокам.sql», без него просто нет полосок сверки), getBlockLog.
   ===================================================================== */
'use strict';
(function () {
  const VERSION = '3.6.1';
  const CFG = window.SPR_CONFIG || {};
  const ROLE_NAMES = {admin: 'администратор', editor: 'редактор', viewer: 'просмотр', pending: 'нет доступа'};
  const UNDER_FLOOR = '00';
  const ITEM_ORDER = ['Плита МОП (П)', 'Перегородка МОП (ВСП, ПНС)', 'Парапет(ПП)', 'ВБК'];
  const TYPE_RENAME = {'Плиты перекрытия': 'Плита МОП (П)', 'Коридорные панели': 'Перегородка МОП (ВСП, ПНС)', 'Парапетные панели': 'Парапет(ПП)', 'Вентблоки': 'ВБК'};
  const HEAD = {
    blocks: ['Проект', 'Шифр проекта 1', 'Шифр проекта 2', 'Секция', 'Этаж', 'Расположение', 'Наименование блока',
      'Уникальное наименование блока', 'Уникальный номер', 'ПНС', 'ВСП', 'НПК', 'Шифр проекта', 'Альбом', 'Загружено', 'Кто загрузил'],
    items: ['Проект', 'Шифр проекта 1', 'Шифр проекта 2', 'Секция', 'Тип изделия', 'Этаж', 'Наименование изделия',
      'Шифр проекта', 'Альбом', 'Загружено', 'Кто загрузил'],
    proj: ['Шифр проекта', 'Проект', 'Шифр проекта 1', 'Шифр проекта 2', 'Создан', 'Обновлён', 'Кто обновил'],
    marks: ['Альбом', 'Файл', 'Лист', 'Марка', 'X', 'Y', 'Решение', 'Кто', 'Когда']
  };
  // столбцы базы в порядке заголовков
  const COLS = {
    blocks: ['project_name', 'c1', 'c2', 'section', 'floor', 'pos', 'name', 'uname', 'uid', 'pns', 'vsp', 'npk', 'project_key', 'album', 'uploaded_at', 'uploaded_by'],
    items: ['project_name', 'c1', 'c2', 'section', 'type', 'floor', 'name', 'project_key', 'album', 'uploaded_at', 'uploaded_by'],
    proj: ['key', 'name', 'c1', 'c2', 'created_at', 'updated_at', 'updated_by'],
    marks: ['album', 'file', 'page', 'mark', 'x', 'y', 'decision', 'who', 'at']
  };
  // другие названия столбцов → стандартные (ключи — в нормальной форме: строчные, «е» вместо «ё»)
  const ALIAS = {
    items: {'тип': 'Тип изделия', 'наименовние': 'Наименование изделия', 'наименование': 'Наименование изделия', 'изделие': 'Наименование изделия'},
    blocks: {'уникальный номер блока': 'Уникальный номер', 'блок': 'Наименование блока'},
    proj: {'название': 'Проект', 'название проекта': 'Проект'}
  };
  // без этих столбцов перенос спросит подтверждение
  const ESSENTIAL = {
    blocks: ['Шифр проекта 1', 'Секция', 'Этаж', 'Расположение', 'Уникальный номер'],
    items: ['Шифр проекта 1', 'Секция', 'Тип изделия', 'Этаж', 'Наименование изделия'],
    proj: ['Шифр проекта', 'Проект']
  };
  const LATIN_COLS = {
    blocks: ['Шифр проекта 1', 'Шифр проекта 2', 'Секция', 'Расположение', 'Наименование блока', 'Уникальное наименование блока', 'Уникальный номер', 'ПНС', 'ВСП', 'НПК', 'Шифр проекта'],
    items: ['Шифр проекта 1', 'Шифр проекта 2', 'Секция', 'Наименование изделия', 'Шифр проекта'],
    proj: ['Шифр проекта', 'Шифр проекта 1', 'Шифр проекта 2']
  };

  let sb = null, USER = null, ROLE = 'pending';
  const $id = id => document.getElementById(id);
  const str = v => v === null || v === undefined ? '' : String(v).trim();
  const escH = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

  /* ---------- только латиница (как в Code.gs) ---------- */
  const TRANSLIT = {'А':'A','Б':'B','В':'B','Г':'G','Д':'D','Е':'E','Ё':'E','Ж':'ZH','З':'Z','И':'I','Й':'Y','К':'K','Л':'L','М':'M','Н':'H','О':'O','П':'P','Р':'P','С':'C','Т':'T','У':'Y','Ф':'F','Х':'X','Ц':'TS','Ч':'CH','Ш':'SH','Щ':'SCH','Ъ':'','Ы':'Y','Ь':'','Э':'E','Ю':'YU','Я':'YA'};
  const LOOK_LOWER = {'а':'a','е':'e','о':'o','р':'p','с':'c','х':'x','у':'y','к':'k'};
  const SIMILAR = 'АВЕКМНОРСТХУ';
  // приписка «(эксп)» — экспериментальный блок — остаётся по-русски
  const EXP_MARK = /(\(\s*эксп\.?\s*\))/i;
  function latin(t) {
    const s = String(t === null || t === undefined ? '' : t);
    if (EXP_MARK.test(s)) return s.split(EXP_MARK).map((p, i) => i % 2 ? p : latin(p)).join('');
    return s.replace(/[А-ЯЁа-яё]/g, ch => {
      const up = ch.toUpperCase(), lo = ch !== up;
      if (lo && LOOK_LOWER[ch]) return LOOK_LOWER[ch];
      const v = TRANSLIT[up] !== undefined ? TRANSLIT[up] : '';
      return lo && SIMILAR.indexOf(up) < 0 ? v.toLowerCase() : v;
    });
  }
  function latinRow(k, r) {
    LATIN_COLS[k].forEach(n => { const i = HEAD[k].indexOf(n); if (i >= 0 && i < r.length) r[i] = latin(r[i]); });
    return r;
  }

  /* ---------- сортировка (как в Code.gs) ---------- */
  function natCmp(a, b) {
    const ra = String(a).match(/\d+|\D+/g) || [], rb = String(b).match(/\d+|\D+/g) || [];
    for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
      const x = ra[i], y = rb[i], nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
      if (nx && ny) { if (+x !== +y) return +x - +y; } else if (x !== y) return x < y ? -1 : 1;
    }
    return ra.length - rb.length;
  }
  function floorKey(f) {
    f = str(f);
    if (/^\d+$/.test(f)) return +f;
    if (/кровл/i.test(f)) return 999;
    if (/^[+-]?\d+[.,]\d+$/.test(f)) return 1000 + parseFloat(f.replace(',', '.'));
    return 5000;
  }
  function sortBlocks(rows) {
    const K = 12, SC = 3, FL = 4, POS = 5;
    return rows.map((r, i) => [r, i]).sort(([a, ia], [b, ib]) =>
      natCmp(a[K], b[K]) || natCmp(a[SC], b[SC]) || floorKey(a[FL]) - floorKey(b[FL]) || natCmp(a[FL], b[FL]) ||
      (a[POS] === '' ? 1 : 0) - (b[POS] === '' ? 1 : 0) || natCmp(a[POS], b[POS]) || ia - ib).map(x => x[0]);
  }
  function sortItems(rows) {
    const K = 7, SC = 3, TP = 4, FL = 5;
    const ti = t => { const i = ITEM_ORDER.indexOf(t); return i < 0 ? ITEM_ORDER.length : i; };
    return rows.map((r, i) => [r, i]).sort(([a, ia], [b, ib]) =>
      natCmp(a[K], b[K]) || ti(a[TP]) - ti(b[TP]) || natCmp(a[SC], b[SC]) ||
      floorKey(a[FL]) - floorKey(b[FL]) || natCmp(a[FL], b[FL]) || ia - ib).map(x => x[0]);
  }
  const sortRowsOf = (k, rows) => k === 'blocks' ? sortBlocks(rows) : sortItems(rows);
  const inPart = (floor, part) => part === 'all' || (part === 'under') === (floor === UNDER_FLOOR);

  /* ---------- запросы ---------- */
  function fail(error) {
    const m = String((error && (error.message || error.error_description)) || error || '');
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return new Error('Нет связи с базой. Проверьте интернет и обновите страницу.');
    if (/JWT|token|not authenticated/i.test(m)) return new Error('Сеанс входа истёк. Обновите страницу и войдите снова.');
    if (/permission denied|row-level security/i.test(m)) return new Error('Нет прав на это действие. Попросите администратора дать вам роль «редактор».');
    return new Error(m);
  }
  async function q(promise) { const {data, error} = await promise; if (error) throw fail(error); return data; }
  async function rpc(fn, args) { return q(sb.rpc(fn, args || {})); }
  async function fetchAll(table, build) { // по 1000 строк — столько база отдаёт за раз
    const out = [];
    for (let from = 0; ; from += 1000) {
      const part = await q(build(sb.from(table).select('*')).order('id').range(from, from + 999));
      out.push(...part);
      if (part.length < 1000) return out;
    }
  }
  const toRow = (k, rec) => COLS[k].map(c => str(rec[c]));
  // номер строки в базе и какие поля исправлены вручную — для ручных правок (v3.1)
  const withMeta = (row, rec) => { row._id = rec.id; row._ed = rec.edited || []; row._orig = rec.orig_name || ''; return row; };

  /* ---------- методы, которые вызывает страница: gas('имя', ...) ---------- */
  const API = {
    async getProjects() {
      const list = (await rpc('get_projects')) || [];
      list.forEach(p => { p.sections = (p.sections || []).slice().sort(natCmp); });
      return list;
    },
    async getProject(key) {
      key = str(key);
      const p = (await API.getProjects()).find(x => x.key === key);
      if (!p) throw new Error('Проект «' + key + '» не найден. Возможно, его только что удалили.');
      const blocks = sortBlocks((await fetchAll('blocks', s => s.eq('project_key', key))).map(r => withMeta(toRow('blocks', r), r)));
      const items = sortItems((await fetchAll('items', s => s.eq('project_key', key))).map(r => withMeta(toRow('items', r), r)));
      const secs = {};
      const add = (r, k, kind, fl) => {
        const s = secs[r[3]] || (secs[r[3]] = {section: r[3], album: '', at: '', by: '', albumUnder: '', atUnder: '', byUnder: '', blocks: 0, under: 0, items: 0});
        const u = r[fl] === UNDER_FLOOR;
        if (kind === 'blocks' && u) s.under++; else s[kind]++;
        const at = r[HEAD[k].indexOf('Загружено')], A = u ? 'Under' : '';
        if (at >= s['at' + A]) { s['at' + A] = at; s['album' + A] = r[HEAD[k].indexOf('Альбом')]; s['by' + A] = r[HEAD[k].indexOf('Кто загрузил')]; }
      };
      blocks.forEach(r => add(r, 'blocks', 'blocks', 4));
      items.forEach(r => add(r, 'items', 'items', 5));
      // последняя версия КЖ каждой секции (3.4); без таблицы версий — просто без них
      try {
        const vs = await q(sb.from('kzh_versions').select('id,section,n,at,issued,who').eq('project_key', key).order('id').range(0, 4999));
        vs.forEach(v => { const s = secs[v.section]; if (s && (!s.ver || v.n > s.ver.n)) s.ver = {n: v.n, at: v.at, issued: v.issued, who: v.who}; });
      } catch (e) { /* SQL 3.4 ещё не выполнен */ }
      return {
        project: p,
        blocks: {head: HEAD.blocks, rows: blocks},
        items: {head: HEAD.items, rows: items},
        sections: Object.keys(secs).sort(natCmp).map(s => secs[s])
      };
    },
    async getSectionInfo(key, section, part) {
      key = latin(str(key)); section = latin(str(section)); part = str(part) || 'all';
      const proj = (await q(sb.from('projects').select('key,name').eq('key', key)))[0];
      const res = {exists: !!proj, name: proj ? proj.name : '', blocks: 0, items: 0, album: '', at: '', editedBlocks: [], editedItems: 0};
      if (!proj) return res;
      for (const k of ['blocks', 'items']) {
        const rows = await fetchAll(k, s => s.eq('project_key', key).eq('section', section));
        rows.forEach(r => {
          if (!inPart(r.floor, part)) return;
          res[k]++;
          if (r.uploaded_at >= res.at) { res.at = r.uploaded_at; res.album = r.album; }
          if (r.edited && r.edited.length) { if (k === 'blocks') res.editedBlocks.push({uid: r.uid, name: r.name, floor: r.floor, pos: r.pos}); else res.editedItems++; }
        });
      }
      return res;
    },
    async saveAlbum(p) {
      const fit = (r, n) => { const o = []; for (let i = 0; i < n; i++) o.push(str(r && r[i])); return o; };
      const body = {
        project: str(p.project), c1: latin(str(p.c1)), c2: latin(str(p.c2)), section: latin(str(p.section)),
        album: str(p.album), who: str(p.who) || (USER && USER.name) || '', part: str(p.part),
        blocks: (p.blocks || []).map(r => latinRow('blocks', fit(r, 12))),
        items: (p.items || []).map(r => latinRow('items', fit(r, 7)))
      };
      if (p.version) body.version = {issued: str(p.version.issued), note: str(p.version.note), mode: str(p.version.mode), changes: p.version.changes || []};
      if (p.dropEdits) body.dropEdits = p.dropEdits;
      if (Array.isArray(p.restoredDels) && p.restoredDels.length) body.restoredDels = p.restoredDels.map(Number).filter(n => n > 0); // 3.5: исправление — раньше не передавалось
      return rpc('save_album', {p: body});
    },
    // строки части секции, которые уже в базе (3.4): для сравнения с новым КЖ
    async getSectionRows(key, section, part) {
      key = latin(str(key)); section = latin(str(section)); part = str(part) || 'all';
      const get = async k => sortRowsOf(k, (await fetchAll(k, s => s.eq('project_key', key).eq('section', section)))
        .filter(r => inPart(r.floor, part)).map(r => withMeta(toRow(k, r), r)));
      let dels = [];
      try { dels = await fetchAll('manual_dels', s => s.eq('project_key', key).eq('section', section)); } catch (e) { /* SQL 3.4 ещё не выполнен */ }
      return {blocks: await get('blocks'), items: await get('items'), dels: dels.filter(d => inPart(d.floor, part))};
    },
    // версии КЖ секции (3.4), новые сверху
    async getVersions(key, section) {
      try {
        const rows = await fetchAll('kzh_versions', s => s.eq('project_key', latin(str(key))).eq('section', latin(str(section))));
        return rows.sort((a, b) => b.n - a.n || b.id - a.id);
      } catch (e) {
        if (/kzh_versions/.test(e.message)) throw new Error('Версии КЖ ещё не включены в базе: запустите в Supabase файл «Версии КЖ 3.4.sql» (SQL Editor → Run).');
        throw e;
      }
    },
    async versionNote(id, issued, note) { return rpc('kzh_version_note', {vid: +id, issued: str(issued), note: str(note)}); },
    // комплектации блоков проекта (3.5)
    async getBlockKits(key) {
      try {
        const rows = await fetchAll('block_kits', s => s.eq('project_key', latin(str(key))));
        return rows.map(r => ({id: r.id, core: r.core, sob: !!r.sob, marks: r.marks || [], items: Array.isArray(r.items) ? r.items : [], files: Array.isArray(r.files) ? r.files : [], at: r.at, who: r.who}));
      } catch (e) {
        if (/block_kits/.test(e.message)) throw new Error('Расшивка блоков ещё не включена в базе: запустите в Supabase файл «3.5 Расшивка блоков.sql» (SQL Editor → Run).');
        throw e;
      }
    },
    async saveBlockKits(p) {
      const kits = (p.kits || []).map(k => ({core: latin(str(k.core)), sob: !!k.sob, marks: (k.marks || []).map(m => latin(str(m))),
        items: (k.items || []).map(x => ({m: latin(str(x.m)), name: str(x.name), qty: +x.qty || 1, kind: x.kind === 'd' ? 'd' : 'a', u: !!x.u})),
        files: (k.files || []).map(str)}));
      return rpc('save_block_kits', {p: {key: latin(str(p.key)), who: str(p.who) || (USER && USER.name) || '', kits}});
    },
    // сводка сверки по проектам и секциям (3.6): [{key, sec, total, kit}]; без SQL 3.6 — null
    async getKitStats() {
      try { return (await rpc('get_kit_stats')) || []; }
      catch (e) { if (/get_kit_stats|block_kits|function/i.test(e.message)) return null; throw e; }
    },
    // журнал ручных правок одного блока (3.6)
    async getBlockLog(key, uid) {
      if (!str(uid)) return [];
      const rows = await q(sb.from('edits_log').select('at,who,field,old_value,new_value,floor,pos').eq('project_key', latin(str(key))).eq('uid', str(uid)).order('id', {ascending: false}).range(0, 199));
      return rows || [];
    },
    async deleteBlockKit(key, core) { return rpc('delete_block_kit', {k: latin(str(key)), c: latin(str(core))}); },
    // ручные правки: blocks [{id, name?, pns?, vsp?, npk?}], items [{id, name}]
    async editRows(p) {
      const fix = o => { const r = {id: o.id}; if (o.del) { r.del = true; return r; } ['name', 'pns', 'vsp', 'npk'].forEach(f => { if (f in o) r[f] = latin(str(o[f])); }); return r; };
      return rpc('edit_rows', {p: {who: (USER && USER.name) || '', blocks: (p.blocks || []).map(fix), items: (p.items || []).map(fix)}});
    },
    // поиск по всей базе (v3.2): блоки — наименование, номер, ПНС/ВСП/НПК; доборные — наименование
    async search(q) {
      let r;
      try { r = (await rpc('search_all', {q: latin(str(q))})) || {}; }
      catch (e) { if (/search_all/.test(e.message)) throw new Error('Поиск ещё не включён в базе: запустите в Supabase файл «Поиск 3.2.sql» (SQL Editor → Run).'); throw e; }
      return {nb: +r.nb || 0, ni: +r.ni || 0, blocks: r.blocks || [], items: r.items || []};
    },
    // раздел «Перемещение ЦФДЭ → ОКЦ» (v3.3): функции базы ctl_…
    async ctl(fn, args) {
      fn = str(fn);
      if (!/^ctl_[a-z_]+$/.test(fn)) throw new Error('Неизвестная команда: ' + fn);
      try { return await rpc(fn, args || {}); }
      catch (e) {
        if (/schema cache|could not find the function|does not exist/i.test(e.message) && /ctl_/.test(e.message))
          throw new Error('Раздел ещё не включён в базе: запустите в Supabase файл «Контроль 3.3.sql» (SQL Editor → Run).');
        throw e;
      }
    },
    async renameProject(key, name) { return rpc('rename_project', {k: str(key), nm: str(name)}); },
    async deleteSection(key, section) { return rpc('delete_section', {k: str(key), sec: str(section)}); },
    async getMarks(album) {
      album = str(album);
      if (!album) return [];
      const rows = await fetchAll('marks', s => s.eq('album', album));
      return rows.map(r => ({file: r.file, page: +r.page, key: r.mark, x: isNaN(+r.x) ? r.x : +r.x, y: +r.y,
        v: r.decision === 'учитывать' ? 'in' : r.decision === 'добавлено вручную' ? 'add' : 'out'}));
    },
    async saveMarks(album, list, who) {
      return rpc('save_marks', {alb: str(album), list: (list || []).map(m => ({file: str(m.file), page: String(m.page), key: str(m.key), x: String(m.x), y: String(m.y), v: m.v})), who: str(who)});
    }
  };
  window.gas = function (fn, ...args) {
    if (!API[fn]) return Promise.reject(new Error('Неизвестная команда: ' + fn));
    return API[fn](...args);
  };

  /* ---------- перенос данных из Google Таблицы (CSV) ---------- */
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', i = 0, inQ = false;
    text = text.replace(/^﻿/, '');
    for (; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(v => String(v).trim() !== ''));
  }
  // заголовки сравниваются без учёта регистра, «ё/е», лишних пробелов и знаков
  const norm = v => str(v).toLowerCase().replace(/ё/g, 'е').replace(/[\s ]+/g, ' ').replace(/[«»"]/g, '').trim();
  function sheetKind(head, fileName) {
    const h = head.map(norm), has = t => h.includes(norm(t));
    if (has('Наименование блока') || has('Уникальное наименование блока')) return 'blocks';
    if (has('Наименование изделия') || (has('Тип изделия') && !has('Наименование блока'))) return 'items';
    if (has('Решение') && has('Марка')) return 'marks';
    if (has('Кто обновил') || (has('Шифр проекта') && has('Проект') && !has('Секция') && (has('Создан') || has('Обновлен') || has('Шифр проекта 1')))) return 'proj';
    const f = norm(fileName);
    if (/доборн/.test(f) && h.some(x => /наименов/.test(x))) return 'items';
    if (/ручные отметки/.test(f)) return 'marks';
    if (/проекты/.test(f) && h.some(x => /шифр/.test(x))) return 'proj';
    return null;
  }
  // строка заголовков — первая из первых 5 строк, по которой узнаётся лист
  function findHead(rows, fileName) {
    for (let i = 0; i < Math.min(5, rows.length); i++) {
      const kind = sheetKind(rows[i], fileName);
      if (kind) return {i, kind};
    }
    return null;
  }
  async function importCsv(files) {
    // диалоги и индикатор — из app.js (общие имена страницы)
    const tell = typeof tellUser === 'function' ? tellUser : (m => Promise.resolve(alert(m)));
    const ask = typeof askUser === 'function' ? askUser : (m => Promise.resolve(confirm(m)));
    const busyF = typeof busy === 'function' ? busy : (() => {});
    const got = {};
    for (const f of files) {
      const rows = parseCSV(await f.text());
      if (!rows.length) continue;
      const found = findHead(rows, f.name);
      if (!found) {
        await tell(`Файл «${f.name}» не похож на лист справочника — пропущен.\n\nПервая строка файла: ${rows[0].slice(0, 12).map(str).join(' | ')}\n\nПришлите эту строку в чат — поправлю распознавание.`);
        continue;
      }
      const {i: hi, kind} = found, head = rows[hi].map(norm);
      // другие названия столбцов (лист, собранный вручную / шаблон Excel)
      head.forEach((h, j) => {
        if (ALIAS[kind] && ALIAS[kind][h]) head[j] = norm(ALIAS[kind][h]);
        // пустой заголовок сразу после «Уникальное наименование блока» — это «Уникальный номер»
        if (kind === 'blocks' && h === '' && head[j - 1] === norm('Уникальное наименование блока') && !head.includes(norm('Уникальный номер'))) head[j] = norm('Уникальный номер');
      });
      const missing = (ESSENTIAL[kind] || []).filter(h => !head.includes(norm(h)));
      if (missing.length && !await ask(`В файле «${f.name}» нет столбцов: ${missing.join(', ')}.\nОни останутся пустыми. Продолжить?`)) return;
      got[kind] = rows.slice(hi + 1).map(r => HEAD[kind].map(h => { const i = head.indexOf(norm(h)); return i < 0 ? '' : str(r[i]); }));
    }
    if (!Object.keys(got).length) { await tell('Не найдено ни одного листа справочника. Скачайте листы Google Таблицы как CSV: Файл → Скачать → CSV (для каждого листа).'); return; }
    // чистка: пустые строки-заготовки, пустое наименование (берётся из уникального), шифр проекта, «Кровля»
    const keyOf = (c1, c2) => [str(c1), str(c2)].filter(Boolean).join('.');
    let dropped = 0, restored = 0;
    if (got.blocks) got.blocks = got.blocks.filter(r => {
      if (!r[12] || /^\.*$/.test(r[12])) r[12] = keyOf(r[1], r[2]);
      if (!r[6] && r[7]) { r[6] = r[7].split('+')[0].trim(); restored++; }
      if (/^кровл/i.test(r[4])) r[4] = 'кровля';
      // блок без наименования (ещё не подтверждено) остаётся, если у него есть уникальный номер
      const ok = r[12] && (r[6] || (r[8] && !/^\.*$/.test(r[8])));
      if (!ok) dropped++;
      return ok;
    });
    if (got.items) got.items = got.items.filter(r => {
      if (!r[7] || /^\.*$/.test(r[7])) r[7] = keyOf(r[1], r[2]);
      if (/^кровл/i.test(r[5])) r[5] = 'кровля';
      const ok = r[7] && r[6];
      if (!ok) dropped++;
      return ok;
    });
    // листа «Проекты» нет или в нём не все проекты — карточки создаются по строкам справочника
    const projMap = {};
    (got.proj || []).forEach(r => { if (r[0]) projMap[r[0]] = r; });
    [['blocks', 12], ['items', 7]].forEach(([k, K]) => (got[k] || []).forEach(r => {
      if (r[K] && !projMap[r[K]]) projMap[r[K]] = [r[K], r[0], r[1], r[2], '', '', ''];
    }));
    if (Object.keys(projMap).length) {
      const d = new Date(Date.now() + 5 * 3600e3).toISOString(), now = d.slice(0, 10) + ' ' + d.slice(11, 16); // время Казахстана
      got.proj = Object.values(projMap).map(r => { r = r.slice(); while (r.length < 7) r.push(''); if (!r[4]) r[4] = now; if (!r[5]) r[5] = now; if (!r[6]) r[6] = 'перенос из Google Таблицы'; return r; });
    }
    // как при открытии старого сайта: старые названия типов и русские буквы исправляются
    if (got.items) got.items.forEach(r => { if (TYPE_RENAME[r[4]]) r[4] = TYPE_RENAME[r[4]]; latinRow('items', r); });
    if (got.blocks) got.blocks.forEach(r => latinRow('blocks', r));
    if (got.proj) { const seen = {}; got.proj = got.proj.map(r => latinRow('proj', r)).filter(r => r[0] && !seen[r[0]] && (seen[r[0]] = 1)); }
    const names = {proj: 'Проекты', blocks: 'Справочник блоков', items: 'Справочник доборных изделий', marks: 'Ручные отметки'};
    let msg = 'Перенести в базу:\n' + Object.keys(got).map(k => `• ${names[k]} — ${got[k].length} строк`).join('\n');
    if (restored) msg += `\n\nУ ${restored} блоков пустое «Наименование блока» — взято из «Уникального наименования».`;
    if (dropped) msg += `\nПропущено пустых строк (нет шифра или наименования): ${dropped}.`;
    const cnt = async t => { const {count, error} = await sb.from(t).select('*', {count: 'exact', head: true}); if (error) throw fail(error); return count || 0; };
    const have = (await cnt('projects')) + (await cnt('blocks')) + (await cnt('items'));
    if (have) msg += `\n\nВ базе уже есть данные (${have} строк). Они будут УДАЛЕНЫ и заменены данными из файлов.`;
    if (!await ask(msg)) return;
    busyF(true, 'Переношу данные…', 0);
    try {
      if (have) {
        await q(sb.from('blocks').delete().gt('id', 0));
        await q(sb.from('items').delete().gt('id', 0));
        await q(sb.from('marks').delete().gt('id', 0));
        await q(sb.from('projects').delete().not('key', 'is', null));
      }
      const put = async (k, table) => {
        const rows = got[k] || [];
        for (let i = 0; i < rows.length; i += 500) {
          busyF(true, `Переношу «${names[k]}»: ${Math.min(i + 500, rows.length)} из ${rows.length}…`);
          await q(sb.from(table).insert(rows.slice(i, i + 500).map(r => Object.fromEntries(COLS[k].map((c, j) => [c, r[j] || ''])))));
        }
      };
      await put('proj', 'projects'); await put('blocks', 'blocks'); await put('items', 'items'); await put('marks', 'marks');
    } catch (e) { busyF(false); await tell('Перенос прерван: ' + fail(e).message + '\nМожно запустить перенос ещё раз — база будет очищена и заполнена заново.'); return; }
    busyF(false);
    await tell('Готово: ' + Object.keys(got).map(k => `${names[k]} — ${got[k].length}`).join(', ') + '.');
    try { APP.loaded = false; loadHome(); } catch (e) { location.reload(); }
  }

  /* ---------- вход и запуск ---------- */
  function showAuth(html) {
    document.body.classList.add('locked');
    const box = $id('authView');
    box.hidden = false;
    box.querySelector('.auth-body').innerHTML = html;
    const g = $id('authGoogle'); if (g) g.onclick = signIn;
    const o = $id('authOut'); if (o) o.onclick = signOut;
  }
  async function signIn() {
    const r = await sb.auth.signInWithOAuth({provider: 'google', options: {redirectTo: location.origin + location.pathname}});
    if (r.error) showAuth(`<p class="auth-err">${escH(fail(r.error).message)}</p><button class="btn primary" id="authGoogle">Войти через Google</button>`);
  }
  async function signOut() { try { await sb.auth.signOut(); } catch (e) { /* всё равно выходим */ } location.replace(location.origin + location.pathname); }

  function userBar() {
    const bar = document.createElement('div');
    bar.id = 'userBar';
    const canEdit = ROLE === 'admin' || ROLE === 'editor';
    bar.innerHTML = `<span>${escH(USER.name || USER.email)}</span><span class="muted">${escH(USER.email)} · ${escH(ROLE_NAMES[ROLE] || ROLE)}</span>` +
      (canEdit ? '<button class="ub-btn" id="ubImport" title="Один раз: перенести данные из старого справочника в Google Таблице">⇪ Перенос из Google Таблицы</button><input type="file" id="ubFiles" accept=".csv,text/csv" multiple hidden>' : '') +
      `<button class="ub-btn" id="ubOut">Выйти</button><span class="muted">v${VERSION}</span>`;
    document.body.insertBefore(bar, document.body.firstChild);
    $id('ubOut').onclick = signOut;
    if (canEdit) {
      $id('ubImport').onclick = () => $id('ubFiles').click();
      $id('ubFiles').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) importCsv(f); };
    }
  }

  // app.js, затем раздел «Перемещение ЦФДЭ → ОКЦ» (kontrol.js) — он пользуется функциями app.js
  // «Блоки (расшивка)» (blocks.js, с версии 3.5) — после kontrol.js, пользуется функциями app.js
  function loadBlocks() {
    const b = document.createElement('script');
    b.src = 'blocks.js?v=' + VERSION;
    b.onerror = () => console.warn('Не загрузился blocks.js — раздел «Блоки (расшивка)» недоступен. Проверьте, что файл лежит рядом с index.html.');
    b.onload = () => { // навигация по этажам и карточка блока (3.6) — после blocks.js, пользуется его разбором марок
      const n = document.createElement('script');
      n.src = 'nav.js?v=' + VERSION;
      n.onerror = () => console.warn('Не загрузился nav.js — экран этажей и карточка блока недоступны.');
      document.body.appendChild(n);
    };
    document.body.appendChild(b);
  }
  function loadApp() {
    const s = document.createElement('script');
    s.src = 'app.js?v=' + VERSION;
    s.onerror = () => showAuth('<p class="auth-err">Не загрузился файл app.js. Проверьте, что он лежит рядом с index.html.</p>');
    s.onload = () => {
      const k = document.createElement('script');
      k.src = 'kontrol.js?v=' + VERSION;
      k.onerror = () => { console.warn('Не загрузился kontrol.js — раздел «Перемещение ЦФДЭ → ОКЦ» недоступен. Проверьте, что файл лежит рядом с index.html.'); loadBlocks(); };
      k.onload = loadBlocks;
      document.body.appendChild(k);
    };
    document.body.appendChild(s);
  }

  async function boot() {
    if (!CFG.url || !CFG.key || /ВСТАВЬТЕ|xxxx/i.test(CFG.url + CFG.key)) {
      showAuth('<p class="auth-err">Сайт ещё не настроен: впишите адрес и ключ проекта Supabase в файл config.js.</p>'); return;
    }
    if (!window.supabase || !window.supabase.createClient) {
      showAuth('<p class="auth-err">Не загрузилась библиотека Supabase. Проверьте интернет и обновите страницу.</p>'); return;
    }
    sb = window.supabase.createClient(CFG.url, CFG.key, {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}});
    let session = null;
    try { session = (await sb.auth.getSession()).data.session; } catch (e) { session = null; }
    const urlErr = new URLSearchParams(location.hash.slice(1) || location.search).get('error_description');
    if (!session) {
      showAuth((urlErr ? `<p class="auth-err">${escH(urlErr)}</p>` : '') +
        '<p>Войдите рабочим Google-аккаунтом.</p><button class="btn primary" id="authGoogle">Войти через Google</button>');
      return;
    }
    if (location.hash && /access_token|error/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    const u = session.user, meta = u.user_metadata || {};
    USER = {id: u.id, email: u.email || '', name: meta.full_name || meta.name || u.email || ''};
    try { ROLE = await rpc('my_role'); } catch (e) { showAuth(`<p class="auth-err">${escH(e.message)}</p><button class="btn" id="authOut">Выйти</button>`); return; }
    if (!['admin', 'editor', 'viewer'].includes(ROLE)) {
      showAuth(`<p>Вы вошли как <b>${escH(USER.email)}</b>, но доступа к справочнику ещё нет.</p><p>Напишите администратору справочника, чтобы он выдал вам роль.</p><button class="btn" id="authOut">Выйти</button>`);
      return;
    }
    try { if (!localStorage.getItem('kzh2.who') && USER.name) localStorage.setItem('kzh2.who', USER.name); } catch (e) { /* нет хранилища */ }
    window.SPR_USER = {...USER, role: ROLE};
    $id('authView').hidden = true;
    document.body.classList.remove('locked');
    userBar();
    sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') location.reload(); });
    loadApp();
  }
  boot();
})();
