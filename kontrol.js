/* =====================================================================
   Справочник проектов 3.3.0 — раздел «Перемещение ЦФДЭ → ОКЦ»
   Отдел ПДО контролирует движение доборных изделий по уже существующим отчётам:
   Оперучёт ЦФДЭ (листы «Выпуск», «Перемещение») + отчёт о вышедших блоках ФЦ.
   Потребность — из справочника блоков (ПНС / ВСП / НПК каждого блока). Справочник не меняется.
   Подключается из db.js после app.js; пользуется его общими функциями (gas, busy, tellUser, buildXlsx…).
   ===================================================================== */
'use strict';
(function () {
  const XLSX_CDN = ['https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js', 'https://unpkg.com/xlsx@0.18.5/dist/xlsx.full.min.js'];
  const KIND = {release: 'Выпуск ЦФДЭ', move: 'Перемещение', fc: 'Блоки ФЦ'};
  const TABS = [['load', 'Загрузка'], ['errors', 'Ошибки учёта'], ['cfde', 'Склад ЦФДЭ'], ['okc', 'Склад ОКЦ'], ['short', 'Нехватка'], ['journal', 'Брак и исправления']];
  const C = {tab: 'load', d: {}, cfdeAll: false, okcAll: false, shortBad: true, open: {}, sec: null};
  const call = (fn, args) => gas('ctl', fn, args || {});
  const whoName = () => { try { return localStorage.getItem('kzh2.who') || (window.SPR_USER && SPR_USER.name) || ''; } catch (e) { return (window.SPR_USER && SPR_USER.name) || ''; } };
  const isEd = () => typeof canEdit === 'function' && canEdit();
  const fD = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : String(s || ''); };
  const nOf = v => (typeof v === 'number' ? v : +v || 0);
  const el = id => document.getElementById(id);

  /* ---------------- разметка раздела ---------------- */
  const css = document.createElement('style');
  css.textContent = `
#ctlView main{max-width:1500px;margin:0 auto}
.ctl-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 14px}
.ctl-tabs button{border:1px solid var(--line,#d7dde6);background:#fff;border-radius:999px;padding:6px 14px;font:inherit;font-size:13px;cursor:pointer;color:var(--ink2,#334155)}
.ctl-tabs button.on{background:var(--accent,#2563eb);border-color:var(--accent,#2563eb);color:#fff}
.ctl-tabs button .n{display:inline-block;min-width:18px;margin-left:6px;padding:0 6px;border-radius:999px;background:rgba(0,0,0,.08);font-size:11px;line-height:17px;text-align:center}
.ctl-tabs button.on .n{background:rgba(255,255,255,.25)}
.ctl-tabs button .n.bad{background:#fee2e2;color:#b91c1c}
.ctl-note{background:#f1f5f9;border-radius:10px;padding:10px 14px;margin:0 0 12px;font-size:13px;color:#334155;line-height:1.5}
.ctl-stats{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 14px}
.ctl-stat{background:#fff;border:1px solid var(--line,#d7dde6);border-radius:12px;padding:10px 14px;min-width:120px;cursor:default}
.ctl-stat b{display:block;font-size:22px;line-height:1.1;font-variant-numeric:tabular-nums}
.ctl-stat span{font-size:12px;color:#64748b}
.ctl-stat.bad b{color:#b91c1c}.ctl-stat.ok b{color:#047857}
a.ctl-stat{text-decoration:none;color:inherit;cursor:pointer}
.ctl-sec{margin:20px 0 8px;font-size:15px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ctl-sec .cnt{font-size:12px;font-weight:600;border-radius:999px;padding:1px 9px;background:#fee2e2;color:#b91c1c}
.ctl-sec .cnt.z{background:#dcfce7;color:#047857}
#ctlView table.grid{margin-bottom:6px}
#ctlView table.grid td{white-space:nowrap}
#ctlView table.grid td.wrap{white-space:normal}
#ctlView table.grid tr.tot td{font-weight:700;background:#f8fafc}
#ctlView table.grid tr.click{cursor:pointer}
#ctlView table.grid tr.click:hover td{background:#f8fafc}
#ctlView table.grid tr.sub td{background:#fbfdff;font-size:12.5px;color:#475569}
.st{display:inline-block;border-radius:999px;padding:1px 9px;font-size:12px;font-weight:600;white-space:nowrap}
.st-ok{background:#dcfce7;color:#047857}.st-wait{background:#e0f2fe;color:#0369a1}.st-cf{background:#fef3c7;color:#92400e}
.st-bad{background:#fee2e2;color:#b91c1c}.st-def{background:#fce7f3;color:#9d174d}.st-na{background:#f1f5f9;color:#64748b}
.neg{color:#b91c1c;font-weight:700}.mono{font-family:var(--mono,ui-monospace,Consolas,monospace)}
.ctl-form{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;background:#fff;border:1px solid var(--line,#d7dde6);border-radius:12px;padding:12px 14px;margin:0 0 10px}
.ctl-form label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:#64748b}
.ctl-form input,.ctl-form select,.ctl-bar input,.ctl-bar select{border:1px solid var(--line,#d7dde6);border-radius:8px;padding:6px 9px;font:inherit;font-size:13px;background:#fff;color:#111827}
.ctl-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 12px}
.ctl-bar label{font-size:13px;color:#334155;display:inline-flex;gap:6px;align-items:center}
.ctl-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px}
.ctl-sug{display:flex;flex-direction:column;gap:4px}
.ctl-sug .row{display:flex;gap:8px;align-items:center}
tr.removed td{color:#94a3b8;text-decoration:line-through}`;
  document.head.appendChild(css);

  const view = document.createElement('div');
  view.id = 'ctlView'; view.className = 'view-wrap'; view.hidden = true;
  view.innerHTML = `<header class="top">
    <button class="btn back" id="cBack">← Проекты</button>
    <div><h1>Перемещение ЦФДЭ → ОКЦ</h1><div class="sub">Контроль доборных изделий: Оперучёт ЦФДЭ (выпуск, перемещение) и вышедшие блоки ФЦ</div></div>
    <div class="spacer"></div>
    <button class="btn" id="cReload" title="Пересчитать отчёты">⟳ Обновить</button>
    <button class="btn primary" id="cUpload" title="Оперучёт ЦФДЭ и/или отчёт о вышедших блоках ФЦ (.xlsx)">⇪ Загрузить файлы</button>
    <input type="file" id="cFiles" accept=".xlsx,.xlsm,.xls" multiple hidden>
  </header>
  <main><nav class="ctl-tabs" id="cTabs"></nav><div id="cBody"></div></main>`;
  const home = el('homeView');
  home.parentNode.insertBefore(view, home.nextSibling);

  const hb = document.createElement('button');
  hb.className = 'btn'; hb.id = 'hCtl'; hb.textContent = '⇄ Перемещение ЦФДЭ → ОКЦ';
  hb.title = 'Контроль доборных изделий: выпуск, перемещение, склады, нехватка';
  el('hNew').parentNode.insertBefore(hb, el('hNew'));
  hb.onclick = () => openCtl();

  // общий переключатель экранов из app.js + новый экран
  const baseSetView = window.setView;
  window.setView = function (v) {
    view.hidden = v !== 'ctl';
    if (v !== 'ctl') return baseSetView(v);
    ['homeView', 'projView', 'toolView'].forEach(id => { if (el(id)) el(id).hidden = true; });
    APP.view = 'ctl';
    window.scrollTo(0, 0);
  };

  el('cBack').onclick = () => loadHome();
  el('cReload').onclick = () => { C.d = {}; show(C.tab); };
  el('cUpload').onclick = () => { if (!isEd()) { tellUser('Загружать файлы может только редактор.'); return; } el('cFiles').click(); };
  el('cFiles').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) uploadFiles(f); };
  el('cTabs').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (b) show(b.dataset.t); });

  function openCtl() { setView('ctl'); C.d = {}; show(C.tab); }
  function tabs() {
    const err = C.d.errors ? errCount(C.d.errors) : null;
    el('cTabs').innerHTML = TABS.map(([k, n]) => `<button data-t="${k}" class="${C.tab === k ? 'on' : ''}">${n}${k === 'errors' && err !== null ? `<span class="n${err ? ' bad' : ''}">${err}</span>` : ''}</button>`).join('');
  }
  async function need(key, fn, args) {
    if (!C.d[key]) C.d[key] = await call(fn, args);
    return C.d[key];
  }
  async function show(t) {
    C.tab = t; tabs();
    const body = el('cBody');
    body.onclick = null;
    body.innerHTML = '<div class="empty">Считаю…</div>';
    try {
      if (t === 'load') renderLoad(await need('lists', 'ctl_lists'));
      else if (t === 'errors') renderErrors(await need('errors', 'ctl_errors'));
      else if (t === 'cfde') renderCfde(await need('cfde', 'ctl_stock_cfde'));
      else if (t === 'okc') renderOkc(await need('okc', 'ctl_stock_okc'));
      else if (t === 'short') renderShort(await need('sections', 'ctl_sections'));
      else if (t === 'journal') renderJournal(await need('lists', 'ctl_lists'));
    } catch (e) { body.innerHTML = `<div class="pc-err">${esc(errText(e))}</div>`; }
    tabs();
  }
  const refresh = () => { C.d = {}; show(C.tab); };

  /* ---------------- чтение Excel ---------------- */
  let XL = null;
  function loadXlsxLib() {
    if (XL) return Promise.resolve(XL);
    if (window.XLSX) return Promise.resolve(XL = window.XLSX);
    return XLSX_CDN.reduce((p, url) => p.catch(() => new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = url;
      s.onload = () => window.XLSX ? res(XL = window.XLSX) : rej(new Error('нет XLSX'));
      s.onerror = () => { s.remove(); rej(new Error('не загрузился ' + url)); };
      document.head.appendChild(s);
    })), Promise.reject(new Error('start'))).catch(() => { throw new Error('Не загрузился модуль чтения Excel из интернета. Проверьте интернет и обновите страницу.'); });
  }
  const hnorm = v => String(v ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[\s ]+/g, ' ').replace(/[«»"]/g, '').trim();
  const pad = n => String(n).padStart(2, '0');
  function toDay(v) {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number' && v > 20000 && v < 80000) { const d = XL.SSF.parse_date_code(v); return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : ''; }
    if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
    if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; if (+m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) return `${y}-${pad(m[2])}-${pad(m[1])}`; }
    return '';
  }
  const cellText = (v, isDate) => {
    if (v === null || v === undefined) return '';
    if (isDate && typeof v === 'number') return fD(toDay(v));
    return String(v).trim();
  };
  // столбцы: поле → проверка заголовка (первый подходящий столбец; otk — все инспекторы)
  const COLS = {
    release: {day: h => /дата формов/.test(h), shift: h => /^смена/.test(h), span: h => /прол[её]т/.test(h), master: h => h === '-' || /мастер/.test(h),
      uid: h => /формованн/.test(h) || /уникальн\S* номер/.test(h), nomen: h => /номенклатур/.test(h), qty: h => /^кол/.test(h), area: h => /участ/.test(h),
      kind: h => /вид издел/.test(h), konstr: h => /конструкт/.test(h), note: h => /примечан/.test(h), otk: h => /инспектор|отк/.test(h),
      accepted: h => /дата прием/.test(h), cipher: h => /^шифр/.test(h), act: h => /акт/.test(h), defect: h => /^брак/.test(h)},
    move: {day: h => /^дата/.test(h) && !/формов/.test(h), master: h => /мастер/.test(h), dest: h => /склад|получат/.test(h), uid: h => /уникальн|формованн/.test(h),
      nomen: h => /номенклатур/.test(h), qty: h => /^кол/.test(h), matched: h => /соответств/.test(h)},
    fc: {day: h => /дата/.test(h), uid: h => /уникальн\S* номер/.test(h), uname: h => /уникальн\S* наимен/.test(h),
      name: h => !/уникальн/.test(h) && /наименован|^блок|марка/.test(h), project: h => /проект/.test(h), section: h => /секци/.test(h),
      floor: h => /этаж/.test(h), pos: h => /располож|позиц/.test(h), note: h => /примечан/.test(h)}
  };
  function mapCols(kind, head) {
    const map = {}, rules = COLS[kind];
    head.forEach((h, i) => {
      for (const f in rules) {
        if (!rules[f](h)) continue;
        if (f === 'otk') (map.otk ||= []).push(i);
        else if (map[f] === undefined) map[f] = i;
        break;
      }
    });
    return map;
  }
  function sheetKind(head, sheetName, fileName) {
    const has = re => head.some(h => re.test(h));
    if (has(/дата формов/) && has(/формованн/)) return 'release';
    if ((has(/склад/) && has(/уникальн|формованн/)) || (/перем/i.test(sheetName) && has(/уникальн|формованн/))) return 'move';
    if (has(/формованн/) && /выпуск/i.test(sheetName)) return 'release';
    if ((/блок|фц|fc|вышедш/i.test(sheetName + ' ' + fileName) || has(/^блок|наименование блока|уникальн\S* номер/)) && head.filter(Boolean).length >= 1) return 'fc';
    return null;
  }
  function readSheet(rows, sheetName, fileName) {
    let best = null;
    for (let i = 0; i < Math.min(15, rows.length); i++) {
      const head = rows[i].map(hnorm);
      const kind = sheetKind(head, sheetName, fileName);
      if (!kind) continue;
      const map = mapCols(kind, head);
      const score = Object.keys(map).length;
      if (map.uid === undefined && !(kind === 'fc' && (map.name !== undefined || map.uname !== undefined))) continue;
      if (!best || score > best.score) best = {i, kind, map, head, score};
    }
    if (!best) return null;
    const {i: hi, kind, map, head} = best;
    const out = [];
    let lastDay = '', carried = 0, skipped = 0, noDay = 0;
    for (let r = hi + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || !row.some(v => String(v ?? '').trim() !== '')) continue;
      const g = f => map[f] === undefined ? '' : cellText(row[map[f]], /дата/.test(head[map[f]]));
      const o = {row: r + 1};
      let day = map.day === undefined ? '' : toDay(row[map.day]);
      if (!day && lastDay && map.day !== undefined) { day = lastDay; carried++; }
      if (day) lastDay = day;
      o.day = day;
      for (const f in COLS[kind]) if (f !== 'day' && f !== 'otk') o[f] = g(f);
      if (map.otk) o.otk = map.otk.map(i => cellText(row[i])).filter(Boolean).join(', ');
      if (kind === 'fc') {
        o.raw = row.map((v, i) => cellText(v, /дата/.test(head[i] || ''))).filter(Boolean).join(' | ');
        if (!o.uid && !o.uname && !o.name && !o.raw) { skipped++; continue; }
      } else if (!o.uid) { skipped++; continue; }
      if (!o.day) noDay++;
      out.push(o);
    }
    return {kind, sheet: sheetName, file: fileName, rows: out, carried, skipped, noDay, hasDay: map.day !== undefined, cols: Object.keys(map)};
  }
  async function uploadFiles(files) {
    busy(true, 'Загружаю модуль чтения Excel…', .05);
    try { await loadXlsxLib(); } catch (e) { busy(false); tellUser(e.message); return; }
    const found = [];
    for (const f of files) {
      busy(true, `Читаю «${f.name}»…`, .2);
      let wb;
      try { wb = XL.read(new Uint8Array(await f.arrayBuffer()), {type: 'array', cellDates: false}); }
      catch (e) { busy(false); await tellUser(`Не удалось открыть «${f.name}»: ${e.message}`); continue; }
      let any = false;
      for (const sn of wb.SheetNames) {
        const rows = XL.utils.sheet_to_json(wb.Sheets[sn], {header: 1, raw: true, defval: ''});
        const res = readSheet(rows, sn, f.name);
        if (res && res.rows.length) { found.push(res); any = true; }
      }
      if (!any) { busy(false); await tellUser(`В файле «${f.name}» не найдено листов «Выпуск», «Перемещение» или отчёта о блоках ФЦ.\nЛисты: ${wb.SheetNames.join(', ')}.\nПришлите файл в чат — поправлю распознавание.`); }
    }
    busy(false);
    if (!found.length) return;
    // отчёт ФЦ без столбца даты — спросить дату выхода
    for (const x of found) if (x.kind === 'fc' && (!x.hasDay || x.noDay)) {
      const d = await promptUser(`«${x.file}», лист «${x.sheet}»: ${x.hasDay ? `у ${x.noDay} строк нет даты` : 'нет столбца с датой'}.\nДата выхода блоков (ДД.ММ.ГГГГ):`, fD(new Date(Date.now() + 5 * 3600e3).toISOString()));
      if (d === null) return;
      const day = toDay(d);
      if (!day) { await tellUser('Дата не распознана — загрузка отменена.'); return; }
      x.rows.forEach(r => { if (!r.day) r.day = day; });
    }
    const lines = found.map(x => {
      const days = [...new Set(x.rows.map(r => r.day).filter(Boolean))].sort();
      return `• ${KIND[x.kind]} — «${x.file}», лист «${x.sheet}»: строк ${x.rows.length}` +
        (days.length ? `, дни ${days.length > 4 ? fD(days[0]) + ' – ' + fD(days[days.length - 1]) + ` (${days.length})` : days.map(fD).join(', ')}` : '') +
        (x.skipped ? `\n   пропущено строк без номера: ${x.skipped}` : '') + (x.carried ? `\n   дата взята из строки выше: ${x.carried}` : '') +
        (x.rows.some(r => !r.day) ? `\n   без даты (не загрузятся): ${x.rows.filter(r => !r.day).length}` : '');
    });
    if (!await askUser(`Загрузить в базу:\n${lines.join('\n')}\n\nЕсли эти дни уже загружались, они будут заменены целиком.`)) return;
    const done = [];
    try {
      for (let k = 0; k < found.length; k++) {
        const x = found[k];
        // по дням, не больше ~3000 строк за запрос (каждый день — целиком в одном запросе)
        const byDay = {};
        x.rows.filter(r => r.day).forEach(r => (byDay[r.day] ||= []).push(r));
        const groups = []; let cur = [];
        Object.keys(byDay).sort().forEach(d => { if (cur.length && cur.length + byDay[d].length > 3000) { groups.push(cur); cur = []; } cur = cur.concat(byDay[d]); });
        if (cur.length) groups.push(cur);
        let ins = 0, del = 0;
        for (let g = 0; g < groups.length; g++) {
          busy(true, `Загружаю: ${KIND[x.kind]} (${g + 1} из ${groups.length})…`, (k + (g + 1) / groups.length) / found.length);
          const r = await call('ctl_load', {p: {kind: x.kind, file: x.file + ' / ' + x.sheet, who: whoName(), rows: groups[g]}});
          ins += r.inserted; del += r.deleted;
        }
        done.push(`${KIND[x.kind]}: загружено ${ins}${del ? `, заменено ${del}` : ''}`);
      }
    } catch (e) { busy(false); await tellUser('Загрузка прервана: ' + errText(e) + (done.length ? '\n\nУже загружено:\n' + done.join('\n') : '')); refresh(); return; }
    busy(false);
    C.d = {};
    await tellUser('Готово.\n' + done.join('\n'));
    show('errors');
  }

  /* ---------------- общие куски ---------------- */
  const table = (head, rows, cls) => `<table class="grid ${cls || ''}"><thead><tr>${head.map(h => `<th${/^(Выпущено|Получено|Ушло|Брак|Остаток|Нужно|На |ЦФДЭ|Не хватает|Строк|Дней|Сколько|Другое)/.test(h) ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="empty">Нет</td></tr>`}</tbody></table>`;
  const sec = (title, n, id) => `<h3 class="ctl-sec" id="${id || ''}">${title} <span class="cnt${n ? '' : ' z'}">${n}</span></h3>`;
  const stat = (n, label, cls, href) => `<${href ? `a href="#${href}"` : 'div'} class="ctl-stat ${cls || ''}"><b>${n}</b><span>${label}</span></${href ? 'a' : 'div'}>`;
  function exportX(name, sheets) {
    const S2 = sheets.map(([title, head, rows, widths]) => ({
      name: title, cols: widths || head.map(() => 16), freeze: 1,
      rows: [head.map(h => ({v: h, s: 2})), ...rows.map(r => r.map(v => typeof v === 'number' ? {v, s: 4} : {v: v === null || v === undefined ? '' : String(v), s: 3}))],
      filter: rows.length ? `A1:${colL(head.length - 1)}${rows.length + 1}` : null
    }));
    saveBlob(`${name} ${new Date().toLocaleDateString('ru-RU')}.xlsx`, buildXlsx(S2));
  }
  const xBtn = id => `<button class="btn small" id="${id}">⭳ Скачать Excel</button>`;

  /* ---------------- Загрузка ---------------- */
  function renderLoad(L) {
    const col = (k, hint) => `<div><h3 class="ctl-sec">${KIND[k]} <span class="cnt z">${L[k].length} дн.</span></h3><p class="small muted">${hint}</p>` +
      table(['День', 'Строк', 'Файл', 'Загружено'], L[k].slice(0, 40).map(x => `<tr><td>${fD(x.day)}</td><td class="num">${x.n}</td><td class="wrap small">${esc(x.file)}</td><td class="small muted">${esc(fmtAt(x.at))} · ${esc(x.by)}</td></tr>`)) +
      (L[k].length > 40 ? `<p class="small muted">… и ещё ${L[k].length - 40} дн.</p>` : '') + '</div>';
    el('cBody').innerHTML = `<div class="ctl-note"><b>Как пользоваться.</b> Загрузите файл Оперучёта ЦФДЭ (листы «Выпуск» и «Перемещение» распознаются сами) и отчёт о вышедших блоках ФЦ — можно выбрать сразу несколько файлов.
      Повторная загрузка дня заменяет этот день целиком, так что исправленный файл можно просто загрузить ещё раз.
      Номера сравниваются заглавными латинскими буквами (Pnu = PNU), дубли не задваивают остатки.<br>
      Отчёты: <b>Ошибки учёта</b> — что не сходится в самом оперучёте; <b>Склад ЦФДЭ</b> = выпущено − перемещено − брак; <b>Склад ОКЦ</b> = получено − ушло в вышедшие блоки (по составу блока из справочника) − брак;
      <b>Нехватка</b> — для блоков секции, которые ещё не вышли: каких изделий нет и почему. Брак и исправления номеров ПДО вносит вручную — каждая запись попадает в журнал.</div>
      <div class="ctl-cols">${col('release', 'Лист «Выпуск»: дата формования, формованное изделие (уникальный номер), участок, брак.')}${col('move', 'Лист «Перемещение»: дата, склад-получатель (ОКЦ / СГП), уникальный номер.')}${col('fc', 'Отчёт о вышедших блоках: дата и уникальный номер блока (17.02.05.02.05) или уникальное наименование.')}</div>`;
  }

  /* ---------------- Ошибки учёта ---------------- */
  const errCount = E => E.movedNoRelease.length + E.dupRelease.length + E.dupMove.length + E.notMoved.length + E.moveBeforeRelease.length + E.badFormat.length + E.fcUnmatched.length;
  function renderErrors(E) {
    const ed = isEd();
    let h = `<div class="ctl-bar"><span class="small muted">Расчётный день — ${fD(E.ref)} (последний загруженный). Выпущено «больше суток назад» — отформовано до ${fD(addDays(E.ref, -1))}.</span><span style="flex:1"></span>${xBtn('xErr')}</div>
      <div class="ctl-stats">${stat(E.movedNoRelease.length, 'перемещено, нет в выпуске', E.movedNoRelease.length ? 'bad' : 'ok', 'e1')}${stat(E.notMoved.length, 'выпущено и не отправлено', E.notMoved.length ? 'bad' : 'ok', 'e2')}
      ${stat(E.dupRelease.length, 'дубли в выпуске', E.dupRelease.length ? 'bad' : 'ok', 'e3')}${stat(E.dupMove.length, 'дубли в перемещении', E.dupMove.length ? 'bad' : 'ok', 'e4')}
      ${stat(E.moveBeforeRelease.length, 'перемещено раньше выпуска', E.moveBeforeRelease.length ? 'bad' : 'ok', 'e5')}${stat(E.badFormat.length, 'неверный формат номера', E.badFormat.length ? 'bad' : 'ok', 'e6')}
      ${stat(E.fcUnmatched.length, 'блоки ФЦ не найдены', E.fcUnmatched.length ? 'bad' : 'ok', 'e7')}</div>`;
    if (E.lowercase) h += `<div class="ctl-note">Строк, где номер написан строчными буквами (Pnu вместо PNU): <b>${E.lowercase}</b>. При сверке они приводятся к заглавным — это не ошибка, но мастерам стоит писать одинаково.</div>`;
    h += sec('Перемещено, но нет в выпуске', E.movedNoRelease.length, 'e1') +
      `<p class="small muted">Чаще всего — опечатка в номере. Справа — похожие выпущенные номера; «Исправить» запишет исправление (в журнал), и строка перемещения будет считаться с верным номером. Если похожего нет — возможно, панель выпущена раньше первого загруженного дня.</p>` +
      table(['Дата', 'Номер в перемещении', 'Склад', 'Мастер', 'Похожие номера в выпуске'], E.movedNoRelease.map((x, i) => `<tr><td>${fD(x.day)}</td><td class="mono">${esc(x.raw)}</td><td>${esc(x.dest)}</td><td class="small">${esc(x.master)}</td>
        <td class="wrap"><div class="ctl-sug">${x.sug.length ? x.sug.map((s, j) => `<div class="row"><span class="mono">${esc(s.uid)}</span><span class="small muted">${fD(s.day)} · ${esc(s.why)}${s.moved ? ' · уже перемещён' : ''}</span>${ed ? ` <button class="btn small" data-fix="${i}:${j}">Исправить</button>` : ''}</div>`).join('') : '<span class="small muted">похожих нет</span>'}
        ${ed ? `<div class="row"><button class="btn small" data-fixm="${i}">Свой номер…</button></div>` : ''}</div></td></tr>`));
    h += sec('Выпущено больше суток назад и не отправлено', E.notMoved.length, 'e2') +
      `<p class="small muted">Только панели PNC / PNU / PVT. Если панель забракована — отметьте брак, она уйдёт со склада ЦФДЭ.</p>` +
      table(['Дата формования', 'Номер', 'Участок', 'Дней', ''], E.notMoved.map((x, i) => `<tr><td>${fD(x.day)}</td><td class="mono">${esc(x.uid)}</td><td>${esc(x.area)}</td><td class="num">${x.age}</td><td>${ed ? `<button class="btn small" data-def="${i}">Брак…</button>` : ''}</td></tr>`));
    h += sec('Дубли в выпуске', E.dupRelease.length, 'e3') + `<p class="small muted">Один номер записан несколько раз (например, «кассета» и «4 пролет» в разные смены). В остатках считается один раз; исправить нужно в самом оперучёте.</p>` +
      table(['Номер', 'Сколько', 'Строки'], E.dupRelease.map(x => `<tr><td class="mono">${esc(x.uid)}</td><td class="num">${x.n}</td><td class="wrap small">${x.rows.map(r => `${fD(r.day)}${r.shift ? ', смена ' + esc(r.shift) : ''}${r.area ? ', ' + esc(r.area) : ''}${r.row ? ' (стр. ' + r.row + ')' : ''}`).join('; ')}</td></tr>`));
    h += sec('Дубли в перемещении', E.dupMove.length, 'e4') +
      table(['Номер', 'Сколько', 'Строки'], E.dupMove.map(x => `<tr><td class="mono">${esc(x.uid)}</td><td class="num">${x.n}</td><td class="wrap small">${x.rows.map(r => `${fD(r.day)} → ${esc(r.dest)}${r.master ? ', ' + esc(r.master) : ''}${r.row ? ' (стр. ' + r.row + ')' : ''}`).join('; ')}</td></tr>`));
    h += sec('Перемещено раньше даты формования', E.moveBeforeRelease.length, 'e5') +
      table(['Номер', 'Перемещено', 'Отформовано'], E.moveBeforeRelease.map(x => `<tr><td class="mono">${esc(x.uid)}</td><td>${fD(x.moved)}</td><td>${fD(x.released)}</td></tr>`));
    h += sec('Неверный формат номера', E.badFormat.length, 'e6') + `<p class="small muted">Ожидается «МАРКА+номер», например PNU-13A+33820.</p>` +
      table(['Где', 'Дата', 'Как записано', 'Строка'], E.badFormat.map(x => `<tr><td>${esc(x.src)}</td><td>${fD(x.day)}</td><td class="mono">${esc(x.raw)}</td><td class="num">${x.row || ''}</td></tr>`));
    h += sec('Блоки ФЦ не найдены в справочнике', E.fcUnmatched.length, 'e7') + `<p class="small muted">Блок ищется по уникальному номеру (17.02.05.02.05), затем по уникальному наименованию, затем по наименованию, если оно в справочнике одно. Не найденные блоки не списывают изделия со склада ОКЦ.</p>` +
      table(['Дата', 'Строка отчёта', 'Номер', 'Наименование'], E.fcUnmatched.map(x => `<tr><td>${fD(x.day)}</td><td class="wrap small">${esc(x.raw)}</td><td class="mono">${esc(x.uid)}</td><td class="mono">${esc(x.name)}</td></tr>`));
    el('cBody').innerHTML = h;
    el('xErr').onclick = () => exportX('Ошибки учёта ЦФДЭ-ОКЦ', [
      ['Нет в выпуске', ['Дата', 'Номер в перемещении', 'Склад', 'Мастер', 'Похожие номера'], E.movedNoRelease.map(x => [fD(x.day), x.raw, x.dest, x.master, x.sug.map(s => `${s.uid} (${s.why})`).join('; ')]), [12, 22, 10, 18, 60]],
      ['Не отправлено', ['Дата формования', 'Номер', 'Участок', 'Дней'], E.notMoved.map(x => [fD(x.day), x.uid, x.area, x.age]), [14, 22, 14, 8]],
      ['Дубли выпуска', ['Номер', 'Сколько', 'Строки'], E.dupRelease.map(x => [x.uid, x.n, x.rows.map(r => `${fD(r.day)} ${r.shift ? 'смена ' + r.shift : ''} ${r.area || ''} стр.${r.row || ''}`).join('; ')]), [22, 8, 70]],
      ['Дубли перемещения', ['Номер', 'Сколько', 'Строки'], E.dupMove.map(x => [x.uid, x.n, x.rows.map(r => `${fD(r.day)} → ${r.dest} стр.${r.row || ''}`).join('; ')]), [22, 8, 70]],
      ['Раньше выпуска', ['Номер', 'Перемещено', 'Отформовано'], E.moveBeforeRelease.map(x => [x.uid, fD(x.moved), fD(x.released)]), [22, 12, 12]],
      ['Формат номера', ['Где', 'Дата', 'Как записано', 'Строка'], E.badFormat.map(x => [x.src, fD(x.day), x.raw, x.row || '']), [12, 12, 26, 8]],
      ['Блоки ФЦ не найдены', ['Дата', 'Строка отчёта', 'Номер', 'Наименование'], E.fcUnmatched.map(x => [fD(x.day), x.raw, x.uid, x.name]), [12, 60, 18, 24]]
    ]);
    el('cBody').onclick = async e => {
      const a = e.target.closest('a[href^="#e"]');
      if (a) { e.preventDefault(); const t = el(a.getAttribute('href').slice(1)); if (t) t.scrollIntoView({behavior: 'smooth', block: 'start'}); return; }
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.fix || b.dataset.fixm !== undefined) {
        const x = E.movedNoRelease[+(b.dataset.fix || b.dataset.fixm).split(':')[0]];
        let right = b.dataset.fix ? x.sug[+b.dataset.fix.split(':')[1]].uid : await promptUser(`Верный номер для «${x.raw}» (перемещение ${fD(x.day)}):`, x.uid);
        if (!right) return;
        if (b.dataset.fix && !await askUser(`Считать номер «${x.uid}» в перемещении как «${right}»?\nЗапись попадёт в журнал; отменить можно на вкладке «Брак и исправления».`)) return;
        await act(() => call('ctl_fix_add', {p: {wrong: x.uid, right, scope: 'перемещение', note: 'из отчёта «Ошибки учёта»', who: whoName()}}));
      } else if (b.dataset.def !== undefined) {
        const x = E.notMoved[+b.dataset.def];
        const reason = await promptUser(`Брак: ${x.uid} (ЦФДЭ, отформовано ${fD(x.day)}).\nПричина (ОТК, поломка…):`, '');
        if (reason === null) return;
        await act(() => call('ctl_defect_add', {p: {uid: x.uid, place: 'ЦФДЭ', day: E.ref, reason, who: whoName()}}));
      }
    };
  }
  function addDays(d, n) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  async function act(fn) {
    busy(true, 'Сохраняю…', .5);
    try { await fn(); busy(false); refresh(); } catch (e) { busy(false); tellUser('Не сохранено: ' + errText(e)); }
  }

  /* ---------------- Склад ЦФДЭ ---------------- */
  function renderCfde(D) {
    const list = D.marks.filter(m => C.cfdeAll || m.tracked);
    const sum = f => list.reduce((a, m) => a + nOf(m[f]), 0);
    const rows = [];
    for (const m of list) {
      const op = C.open['c' + m.mkey];
      rows.push(`<tr class="${m.stock ? 'click' : ''}" data-k="c${esc(m.mkey)}"><td class="mono">${m.stock ? (op ? '▾ ' : '▸ ') : ''}${esc(m.mark)}</td><td class="num">${m.released}</td><td class="num">${m.okc}</td><td class="num">${m.sgp}</td><td class="num">${m.other || ''}</td><td class="num">${m.defect || ''}</td><td class="num${m.stock < 0 ? ' neg' : ''}"><b>${m.stock}</b></td></tr>`);
      if (op) m.items.forEach(it => rows.push(`<tr class="sub"><td class="mono">  ${esc(it.uid)}</td><td colspan="2">${fD(it.day)}${it.area ? ' · ' + esc(it.area) : ''}</td><td colspan="4">${it.age <= 1 ? '<span class="st st-wait">свежий — ждёт отправки</span>' : `<span class="st st-cf">лежит ${it.age} дн.</span>`}</td></tr>`));
    }
    rows.push(`<tr class="tot"><td>Итого</td><td class="num">${sum('released')}</td><td class="num">${sum('okc')}</td><td class="num">${sum('sgp')}</td><td class="num">${sum('other') || ''}</td><td class="num">${sum('defect') || ''}</td><td class="num">${sum('stock')}</td></tr>`);
    el('cBody').innerHTML = `<div class="ctl-bar"><label><input type="checkbox" id="cfAll" ${C.cfdeAll ? 'checked' : ''}> все изделия (не только панели PNC / PNU / PVT)</label><span style="flex:1"></span>${xBtn('xCf')}</div>
      <div class="ctl-note">Склад ЦФДЭ = выпущено − перемещено (ОКЦ, СГП) − брак, по загруженным дням. Каждый номер считается один раз. Щелчок по марке — список номеров на складе.
      ${C.cfdeAll ? '<br>Изделия, которых нет в перемещении (PS, LM, PL, PK, PP, VBK…), копятся здесь как «остаток» — их движение по этим отчётам не видно.' : ''}</div>` +
      table(['Марка', 'Выпущено', 'На ОКЦ', 'На СГП', 'Другое', 'Брак', 'Остаток'], rows);
    el('cfAll').onchange = e => { C.cfdeAll = e.target.checked; renderCfde(D); };
    el('cBody').onclick = e => { const tr = e.target.closest('tr.click'); if (tr) { C.open[tr.dataset.k] = !C.open[tr.dataset.k]; renderCfde(D); } };
    el('xCf').onclick = () => exportX('Склад ЦФДЭ', [
      ['По маркам', ['Марка', 'Выпущено', 'На ОКЦ', 'На СГП', 'Другое', 'Брак', 'Остаток'], list.map(m => [m.mark, m.released, m.okc, m.sgp, m.other, m.defect, m.stock]), [18, 10, 10, 10, 10, 8, 10]],
      ['Номера на складе', ['Марка', 'Номер', 'Дата формования', 'Участок', 'Дней'], list.flatMap(m => m.items.map(it => [m.mark, it.uid, fD(it.day), it.area, it.age])), [18, 24, 14, 14, 8]]
    ]);
  }

  /* ---------------- Склад ОКЦ ---------------- */
  function renderOkc(D) {
    const list = D.marks.filter(m => C.okcAll || m.tracked);
    const sum = f => list.reduce((a, m) => a + nOf(m[f]), 0);
    const neg = list.filter(m => m.stock < 0).length;
    el('cBody').innerHTML = `<div class="ctl-bar"><label><input type="checkbox" id="okAll" ${C.okcAll ? 'checked' : ''}> все марки из состава блоков (не только PNC / PNU / PVT)</label><span style="flex:1"></span>${xBtn('xOk')}</div>
      <div class="ctl-stats">${stat(D.blocks, 'вышедших блоков найдено в справочнике', 'ok')}${stat(D.unmatched, 'строк ФЦ не найдено', D.unmatched ? 'bad' : 'ok')}${stat(neg, 'марок с минусом', neg ? 'bad' : 'ok')}</div>
      <div class="ctl-note">Склад ОКЦ = получено по перемещению − ушло в вышедшие блоки (по ПНС / ВСП / НПК блока в справочнике) − брак ОКЦ.
      Что лежало на ОКЦ до первого загруженного дня, здесь не учтено. <b>Минус</b> — в блоки ушло больше, чем получено: перемещение не записано, ошибка в номере или блок вышел раньше загруженного периода.</div>` +
      table(['Марка', 'Получено', 'Ушло в блоки', 'Брак', 'Остаток'], list.map(m => `<tr><td class="mono">${esc(m.mark)}</td><td class="num">${m.received}</td><td class="num">${m.used}</td><td class="num">${m.defect || ''}</td><td class="num${m.stock < 0 ? ' neg' : ''}"><b>${m.stock}</b></td></tr>`)
        .concat(`<tr class="tot"><td>Итого</td><td class="num">${sum('received')}</td><td class="num">${sum('used')}</td><td class="num">${sum('defect') || ''}</td><td class="num">${sum('stock')}</td></tr>`));
    el('okAll').onchange = e => { C.okcAll = e.target.checked; renderOkc(D); };
    el('xOk').onclick = () => exportX('Склад ОКЦ', [['Склад ОКЦ', ['Марка', 'Получено', 'Ушло в блоки', 'Брак', 'Остаток'], list.map(m => [m.mark, m.received, m.used, m.defect, m.stock]), [18, 10, 12, 8, 10]]]);
  }

  /* ---------------- Нехватка ---------------- */
  const ST_CLS = {'есть на ОКЦ': 'st-ok', 'выпущено, ждёт отправки': 'st-wait', 'на складе ЦФДЭ — не отправлено': 'st-cf', 'брак — нужна замена': 'st-def', 'не изготовлено': 'st-bad', 'не отслеживается': 'st-na'};
  const OK_ST = new Set(['есть на ОКЦ', 'не отслеживается']);
  function renderShort(secs) {
    if (!C.sec && secs.length) C.sec = {key: secs[0].key, section: secs[0].section, f1: '', f2: ''};
    const s = C.sec || {};
    el('cBody').innerHTML = `<div class="ctl-form">
      <label>Проект и секция<select id="shSec">${secs.map((x, i) => `<option value="${i}" ${x.key === s.key && x.section === s.section ? 'selected' : ''}>${esc(x.name || x.key)} · ${esc(x.key)} · секция ${esc(x.section)} (${x.blocks} бл.)</option>`).join('')}</select></label>
      <label>Этажи с<input id="shF1" type="number" min="0" style="width:70px" value="${esc(s.f1)}" placeholder="все"></label>
      <label>по<input id="shF2" type="number" min="0" style="width:70px" value="${esc(s.f2)}" placeholder="все"></label>
      <button class="btn primary" id="shGo">Посчитать</button>
      <span class="small muted" style="flex:1;min-width:260px">Блоки выбранных этажей, которые ещё не вышли по отчёту ФЦ. Изделия раздаются по порядку этаж → расположение: сначала со склада ОКЦ, потом со склада ЦФДЭ.</span></div>
      <div id="shOut"></div>`;
    el('shGo').onclick = async () => {
      const x = secs[+el('shSec').value];
      if (!x) return;
      C.sec = {key: x.key, section: x.section, name: x.name, f1: el('shF1').value, f2: el('shF2').value};
      el('shOut').innerHTML = '<div class="empty">Считаю…</div>';
      try {
        C.short = await call('ctl_shortage', {k: x.key, sec: x.section, f1: C.sec.f1 === '' ? null : +C.sec.f1, f2: C.sec.f2 === '' ? null : +C.sec.f2});
        drawShort();
      } catch (e) { el('shOut').innerHTML = `<div class="pc-err">${esc(errText(e))}</div>`; }
    };
    if (C.short) drawShort();
  }
  function drawShort() {
    const R = C.short, cnt = {};
    R.rows.forEach(r => { cnt[r.status] = (cnt[r.status] || 0) + 1; });
    const rows = R.rows.filter(r => !C.shortBad || !OK_ST.has(r.status));
    let prev = '', h = `<div class="ctl-stats">${stat(R.total, 'блоков в выборке')}${stat(R.released, 'уже вышли (ФЦ)', 'ok')}${stat(R.waiting, 'ждут выхода')}
      ${Object.keys(ST_CLS).filter(k => cnt[k]).map(k => stat(cnt[k], k, k === 'есть на ОКЦ' ? 'ok' : OK_ST.has(k) || k === 'выпущено, ждёт отправки' ? '' : 'bad')).join('')}</div>
      <div class="ctl-bar"><label><input type="checkbox" id="shBad" ${C.shortBad ? 'checked' : ''}> только то, чего нет на ОКЦ</label><span style="flex:1"></span>${xBtn('xSh')}</div>
      <div class="ctl-note">Учитывается только эта секция: если те же марки нужны другим секциям, склад ОКЦ делится между ними. «Не изготовлено» включает и «нет в плане ЦФДЭ» — разделить можно будет, когда появится файл плана ЦФДЭ.</div>`;
    const tr = rows.map(r => {
      const b = r.floor + '|' + r.pos, first = b !== prev; prev = b;
      return `<tr><td>${first ? esc(r.floor) : ''}</td><td>${first ? esc(r.pos) : ''}</td><td class="mono">${first ? esc(r.name) : ''}</td><td>${esc(r.field)}</td><td class="mono">${esc(r.mark)}</td><td><span class="st ${ST_CLS[r.status] || ''}">${esc(r.status)}</span></td></tr>`;
    });
    h += table(['Этаж', 'Расп.', 'Блок', 'Изделие', 'Марка', 'Состояние'], tr);
    h += `<h3 class="ctl-sec">По маркам</h3>` + table(['Марка', 'Нужно', 'На ОКЦ', 'ЦФДЭ: лежит', 'ЦФДЭ: свежие', 'Брак', 'Не хватает'],
      R.marks.map(m => `<tr><td class="mono">${esc(m.mark)}${m.tracked ? '' : ' <span class="st st-na">не отслеживается</span>'}</td><td class="num">${m.need}</td><td class="num">${m.okc}</td><td class="num">${m.old || ''}</td><td class="num">${m.fresh || ''}</td><td class="num">${m.defect || ''}</td><td class="num${m.short ? ' neg' : ''}">${m.short || ''}</td></tr>`));
    el('shOut').innerHTML = h;
    el('shBad').onchange = e => { C.shortBad = e.target.checked; drawShort(); };
    el('xSh').onclick = () => exportX(`Нехватка ${C.sec.key} секция ${C.sec.section}`, [
      ['Блоки', ['Этаж', 'Расположение', 'Блок', 'Уникальный номер', 'Изделие', 'Марка', 'Состояние'], R.rows.map(r => [r.floor, r.pos, r.name, r.uid, r.field, r.mark, r.status]), [8, 12, 24, 18, 10, 16, 30]],
      ['По маркам', ['Марка', 'Нужно', 'На ОКЦ', 'ЦФДЭ лежит', 'ЦФДЭ свежие', 'Брак', 'Не хватает'], R.marks.map(m => [m.mark, m.need, m.okc, m.old, m.fresh, m.defect, m.short]), [18, 8, 8, 10, 10, 8, 10]]
    ]);
  }

  /* ---------------- Брак и исправления, журнал ---------------- */
  function renderJournal(L) {
    const ed = isEd();
    const today = toDayStr(L.ref);
    let h = '';
    if (ed) h += `<div class="ctl-cols"><form class="ctl-form" id="fDef"><b style="flex-basis:100%">Брак</b>
        <label>Уникальный номер<input name="uid" class="mono" placeholder="PNU-13A+33820" required style="width:170px"></label>
        <label>Где<select name="place"><option>ЦФДЭ</option><option>ОКЦ</option></select></label>
        <label>Дата<input name="day" type="date" value="${today}"></label>
        <label>Причина<input name="reason" placeholder="ОТК, скол, поломка…" style="width:150px"></label>
        <label>Примечание<input name="note" style="width:140px"></label>
        <button class="btn primary">Добавить</button></form>
      <form class="ctl-form" id="fFix"><b style="flex-basis:100%">Исправление номера</b>
        <label>Записано<input name="wrong" class="mono" placeholder="PNU-06.2A+34805" required style="width:170px"></label>
        <label>Правильно<input name="right" class="mono" placeholder="PNC-06.2A+34805" required style="width:170px"></label>
        <label>Где<select name="scope"><option value="перемещение">в перемещении</option><option value="выпуск">в выпуске</option><option value="всё">везде</option></select></label>
        <label>Примечание<input name="note" style="width:140px"></label>
        <button class="btn primary">Добавить</button></form></div>`;
    const actv = L.defects.filter(d => !d.removed).length, actf = L.fixes.filter(f => !f.removed).length;
    h += sec('Брак', actv) + table(['Номер', 'Где', 'Дата', 'Причина', 'Примечание', 'Кто, когда', ''], L.defects.slice(0, 300).map(d => `<tr class="${d.removed ? 'removed' : ''}"><td class="mono">${esc(d.uid)}</td><td>${esc(d.place)}</td><td>${fD(d.day)}</td><td class="wrap">${esc(d.reason)}</td><td class="wrap small">${esc(d.note)}</td><td class="small muted">${esc(d.who)} · ${esc(fmtAt(d.at))}${d.removed ? `<br>отменил ${esc(d.removed_who)} · ${esc(fmtAt(d.removed_at))}` : ''}</td><td>${ed && !d.removed ? `<button class="btn small" data-rm="defect:${d.id}">Отменить</button>` : ''}</td></tr>`));
    h += sec('Исправления номеров', actf) + table(['Записано', 'Правильно', 'Где', 'Примечание', 'Кто, когда', ''], L.fixes.slice(0, 300).map(f => `<tr class="${f.removed ? 'removed' : ''}"><td class="mono">${esc(f.wrong_uid)}</td><td class="mono">${esc(f.right_uid)}</td><td>${esc(f.scope)}</td><td class="wrap small">${esc(f.note)}</td><td class="small muted">${esc(f.who)} · ${esc(fmtAt(f.at))}${f.removed ? `<br>отменил ${esc(f.removed_who)} · ${esc(fmtAt(f.removed_at))}` : ''}</td><td>${ed && !f.removed ? `<button class="btn small" data-rm="fix:${f.id}">Отменить</button>` : ''}</td></tr>`));
    h += `<h3 class="ctl-sec">Журнал <span class="small muted" style="font-weight:400">последние 300 записей</span> ${xBtn('xLog')}</h3>` +
      table(['Когда', 'Кто', 'Действие', 'Подробности'], L.log.map(l => `<tr><td class="small">${esc(fmtAt(l.at))}</td><td class="small">${esc(l.who)}</td><td>${esc(l.action)}</td><td class="wrap small">${esc(l.details)}</td></tr>`));
    el('cBody').innerHTML = h;
    el('xLog').onclick = () => exportX('Журнал ЦФДЭ-ОКЦ', [
      ['Журнал', ['Когда', 'Кто', 'Почта', 'Действие', 'Подробности'], L.log.map(l => [fmtAt(l.at), l.who, l.email, l.action, l.details]), [16, 20, 24, 22, 80]],
      ['Брак', ['Номер', 'Где', 'Дата', 'Причина', 'Примечание', 'Кто', 'Когда', 'Отменено'], L.defects.map(d => [d.uid, d.place, fD(d.day), d.reason, d.note, d.who, fmtAt(d.at), d.removed ? `${d.removed_who} ${fmtAt(d.removed_at)}` : '']), [22, 8, 12, 20, 20, 18, 16, 24]],
      ['Исправления', ['Записано', 'Правильно', 'Где', 'Примечание', 'Кто', 'Когда', 'Отменено'], L.fixes.map(f => [f.wrong_uid, f.right_uid, f.scope, f.note, f.who, fmtAt(f.at), f.removed ? `${f.removed_who} ${fmtAt(f.removed_at)}` : '']), [22, 22, 12, 24, 18, 16, 24]]
    ]);
    if (ed) {
      el('fDef').onsubmit = e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); act(() => call('ctl_defect_add', {p: {...f, who: whoName()}})); };
      el('fFix').onsubmit = e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); act(() => call('ctl_fix_add', {p: {...f, who: whoName()}})); };
    }
    el('cBody').onclick = async e => {
      const b = e.target.closest('[data-rm]'); if (!b) return;
      const [what, id] = b.dataset.rm.split(':');
      if (!await askUser(what === 'defect' ? 'Отменить запись о браке? Изделие снова будет считаться на складе.' : 'Отменить исправление номера?')) return;
      act(() => call('ctl_remove', {what, rid: +id, who: whoName()}));
    };
  }
  const toDayStr = d => /^\d{4}-\d{2}-\d{2}/.test(String(d || '')) ? String(d).slice(0, 10) : new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
})();
