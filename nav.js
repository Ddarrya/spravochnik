/* =====================================================================
   Справочник проектов 3.6.0 — навигация «Главная → секция → этаж → блок» и карточка блока (расшивка)
   Главная: на карточке проекта — полоска «сколько блоков уже с комплектацией из файла блока» (SQL 3.6, get_kit_stats).
   Проект: на карточке секции — полоска сверки ПНС/ВСП с файлами блоков.
   Секция, вкладка блоков: вид «По этажам» (ряд этажей → блоки этажа плитками по позициям → карточка блока справа)
   или прежняя «Таблица». Из карточки — полная карточка блока: сверка КЖ2 ↔ файл блока, комплектация, где ещё
   стоит эта марка, журнал ручных правок.
   Справочник и комплектации не меняет; «Взять из блока» — обычная ручная правка (журнал правок), как в 3.5.
   Подключается из db.js после blocks.js; пользуется функциями app.js (gas, esc, busy, askUser, tellUser…)
   и разбором марок blocks.js (BLK_PARSE, BLK).
   ===================================================================== */
'use strict';
(function () {
  const P = window.BLK_PARSE, K = window.BLK;
  if (!P || !K) { console.warn('nav.js: нет blocks.js — экран этажей недоступен.'); return; }
  const nat = (a, b) => String(a).localeCompare(String(b), 'ru', {numeric: true});
  const isEd = () => typeof canEdit === 'function' && canEdit();
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
  const N = {
    mode: store('spr.secMode') === 'table' ? 'table' : 'floors', // вид секции: по этажам / таблица
    floor: null, filter: 'all', pick: null, page: null, hl: '',
    kits: {key: null, list: [], err: '', loading: false},
    stats: null, logs: {}
  };

  const css = document.createElement('style');
  css.textContent = `
.nv-bar{display:flex;flex-direction:column;gap:4px;margin-top:2px}
.nv-track{height:6px;border-radius:3px;background:var(--line2,#eef2f7);display:flex;overflow:hidden}
.nv-track i{display:block;height:100%}.nv-track i.ok{background:var(--ok,#059669)}.nv-track i.bad{background:var(--bad,#dc2626)}.nv-track i.kit{background:var(--ok,#059669)}
.nv-cap{font-size:11.5px;color:var(--muted,#64748b)}.nv-cap.none{color:var(--faint,#94a3b8)}
#pMode{display:inline-flex;gap:4px;margin-right:4px}
.nv-crumbs{font-size:13.5px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 12px}
.nv-crumbs a{color:var(--accent,#1d4ed8);text-decoration:none;cursor:pointer}.nv-crumbs a:hover{text-decoration:underline}
.nv-crumbs .sep{color:var(--faint,#94a3b8)}.nv-crumbs b{color:var(--ink,#0f172a)}
.nv-sum{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px;color:var(--muted,#64748b);margin:0 0 12px}
.nv-floors{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;margin-bottom:16px}
.nv-fl{all:unset;box-sizing:border-box;cursor:pointer;background:var(--panel,#fff);border:1px solid var(--line,#e2e8f0);border-radius:var(--r,12px);padding:8px 6px;text-align:center;box-shadow:var(--sh-1);display:flex;flex-direction:column;gap:2px;transition:border-color .15s,box-shadow .15s}
.nv-fl:hover,.nv-fl:focus-visible{border-color:#bfdbfe}
.nv-fl.on{border-color:var(--accent,#1d4ed8);box-shadow:0 0 0 1px var(--accent,#1d4ed8),var(--sh-2)}
.nv-fl b{font:800 20px/1.1 var(--mono,monospace)}.nv-fl span{font-size:11px;color:var(--muted,#64748b)}
.nv-dots{display:flex;gap:2px;justify-content:center;flex-wrap:wrap;margin-top:4px}
.nv-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#cbd5e1}
.nv-dot.ok{background:var(--ok,#059669)}.nv-dot.diff{background:var(--bad,#dc2626)}.nv-dot.nofile{background:#d97706}.nv-dot.sob{background:#2563eb}
.nv-bar2{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 10px}
.nv-bar2 h2{font-size:16px;margin:0 6px 0 0}
.nv-wrap{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start}
.nv-wrap.with{grid-template-columns:minmax(0,1fr) 400px}
@media (max-width:980px){.nv-wrap.with{grid-template-columns:minmax(0,1fr)}}
.nv-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(178px,1fr));gap:8px}
.nv-tile{all:unset;box-sizing:border-box;cursor:pointer;background:var(--panel,#fff);border:1px solid var(--line,#e2e8f0);border-radius:var(--r,12px);padding:8px 10px;min-height:76px;display:flex;flex-direction:column;gap:3px;box-shadow:var(--sh-1);transition:border-color .15s,box-shadow .15s}
.nv-tile:hover,.nv-tile:focus-visible{border-color:#bfdbfe}
.nv-tile.on{border-color:var(--accent,#1d4ed8);box-shadow:0 0 0 1px var(--accent,#1d4ed8),var(--sh-2)}
.nv-tile.hl{outline:2px dashed #f59e0b;outline-offset:1px}
.nv-tile.sob{background:#fffbeb;border-color:#fcd34d}.nv-tile.u{background:#f5f3ff;border-color:#c4b5fd}.nv-tile.other{background:#f1f5f9}
.nv-tile .t1{display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--muted,#64748b)}
.nv-tile .t2{font-family:var(--mono,monospace);font-size:12.5px;font-weight:700;color:var(--ink,#0f172a);word-break:break-all}
.nv-tile.sob .t2{color:#92400e}.nv-tile.u .t2{color:#5b21b6}.nv-tile.other .t2{color:var(--muted,#64748b)}
.nv-tile .t3{font-family:var(--mono,monospace);font-size:11px;color:var(--muted,#64748b)}
.nv-tile .ed{color:#3b82f6;font-size:11px}
.nv-leg{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted,#64748b);margin-top:12px}
.nv-leg span{display:inline-flex;gap:5px;align-items:center}
.nv-sw{display:inline-block;width:12px;height:12px;border-radius:3px;border:1px solid var(--line,#e2e8f0);background:#fff}
.nv-sw.sob{background:#fffbeb;border-color:#fcd34d}.nv-sw.u{background:#f5f3ff;border-color:#c4b5fd}.nv-sw.other{background:#f1f5f9}
.nv-card{background:var(--panel,#fff);border:1px solid var(--line,#e2e8f0);border-radius:var(--r-lg,16px);box-shadow:var(--sh-1);padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.nv-side{position:sticky;top:calc(var(--hdr-h,64px) + var(--nav-h,52px) + 10px)}
.nv-card h3{margin:0;font-size:15px}
.nv-lab{font-size:11px;color:var(--muted,#64748b);text-transform:uppercase;letter-spacing:.04em}
.nv-mark{font:700 16px/1.3 var(--mono,monospace);word-break:break-all}
.nv-kv{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;font-size:13px}
.nv-kv .v{font-family:var(--mono,monospace);word-break:break-all}
.nv-b{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;white-space:nowrap}
.nv-b.ok{background:var(--ok-weak,#d1fae5);color:var(--ok,#059669)}.nv-b.diff{background:var(--bad-weak,#fee2e2);color:var(--bad,#dc2626)}
.nv-b.nofile{background:var(--warn-weak,#fef3c7);color:var(--warn,#b45309)}.nv-b.sob{background:var(--info-weak,#dbeafe);color:var(--info,#1e40af)}.nv-b.skip,.nv-b.none{background:#f1f5f9;color:#475569}
.nv-why{background:var(--bad-weak,#fee2e2);color:#991b1b;border-radius:8px;padding:7px 10px;font-size:12.5px;line-height:1.5}
.nv-x{all:unset;cursor:pointer;color:var(--faint,#94a3b8);font-size:18px;line-height:1;padding:2px 4px}.nv-x:hover{color:var(--ink,#0f172a)}
.nv-card table.grid th{position:static}
.nv-card table.grid td,.nv-card table.grid th{white-space:normal}
.nv-card table.grid tr.off td{color:var(--faint,#94a3b8)}
.nv-card .acts{display:flex;gap:8px;flex-wrap:wrap}
.nv-head{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:0 0 14px}
.nv-head h2{margin:0;font:700 22px/1.2 var(--mono,monospace);word-break:break-all}
.nv-tiles6{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;margin-bottom:14px}
.nv-info{background:var(--panel,#fff);border:1px solid var(--line,#e2e8f0);border-radius:var(--r,12px);box-shadow:var(--sh-1);padding:8px 12px}
.nv-info .v{font-weight:600;font-size:13px;font-family:var(--mono,monospace);word-break:break-all}
.nv-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:14px;margin-bottom:14px}
.nv-log{font-size:12.5px;line-height:1.7}.nv-log .at{color:var(--muted,#64748b)}
.nv-empty{color:var(--muted,#64748b);font-size:13px}
`;
  document.head.appendChild(css);

  /* ---------------- данные ---------------- */
  function rowsOf(sec) {
    const D = APP.data; if (!D) return [];
    const h = D.blocks.head, ix = n => h.indexOf(n);
    const [iS, iF, iP, iN, iUn, iU, iPn, iV, iNp] = ['Секция', 'Этаж', 'Расположение', 'Наименование блока', 'Уникальное наименование блока', 'Уникальный номер', 'ПНС', 'ВСП', 'НПК'].map(ix);
    return D.blocks.rows.filter(r => sec == null || r[iS] === sec).map(r => ({r, id: r._id, ed: r._ed || [], sec: r[iS], fl: r[iF], pos: r[iP], name: r[iN], uname: r[iUn], uid: r[iU], pns: r[iPn], vsp: r[iV], npk: r[iNp], k: P.blockKey(r[iN])}));
  }
  const kitsReady = () => N.kits.key === APP.cur && !N.kits.loading;
  const kitOf = core => N.kits.list.find(k => k.core === core);
  function stOf(b) {
    if (!b.k) return {st: 'skip'};
    if (!kitsReady() || N.kits.err) return {st: 'none'};
    return K.check(b, N.kits.list);
  }
  const kindOf = b => !b.k ? 'other' : b.k.sob ? 'sob' : b.k.u ? 'u' : 'ob';
  const KIND = {ob: 'ОБ', sob: 'СОБ', u: 'вариант U', other: 'марка не распознана'};
  const kindName = b => kindOf(b) === 'sob' ? P.TYPE_NAME[b.k.t] || 'СОБ' : KIND[kindOf(b)];
  const ST = {ok: 'сверено', diff: 'расхождение', nofile: 'нет файла блока', sob: 'комплектация из файла', skip: 'не сверяется', none: '—'};
  const badge = st => `<span class="nv-b ${st}">${esc(ST[st])}</span>`;
  const shortName = n => String(n || '').replace(/^\d+-\d*(?=[A-Z])/, '');
  const floorLabel = f => f === '00' ? 'ниже 00' : 'этаж';
  function ensureKits() {
    if (!APP.cur || N.kits.key === APP.cur || N.kits.loading) return;
    const key = APP.cur;
    N.kits = {key, list: [], err: '', loading: true};
    gas('getBlockKits', key).then(list => { if (N.kits.key === key) N.kits = {key, list, err: '', loading: false}; })
      .catch(e => { if (N.kits.key === key) N.kits = {key, list: [], err: errText(e), loading: false}; })
      .finally(() => { if (APP.view === 'proj' && APP.cur === key) window.renderProject(); });
  }

  /* ---------------- главная: полоска на карточке проекта ---------------- */
  function homeBars() {
    if (!N.stats) return;
    const by = {};
    N.stats.forEach(s => { const o = by[s.key] || (by[s.key] = {total: 0, kit: 0}); o.total += +s.total || 0; o.kit += +s.kit || 0; });
    document.querySelectorAll('#hCards .pcard[data-key]').forEach(c => {
      const s = by[c.dataset.key], foot = c.querySelector('.pc-foot');
      c.querySelectorAll('.nv-bar').forEach(x => x.remove());
      if (!s || !s.total) return;
      const pc = Math.round(s.kit * 100 / s.total);
      const el = document.createElement('span'); el.className = 'nv-bar';
      el.innerHTML = `<span class="nv-track"><i class="kit" style="width:${pc}%"></i></span><span class="nv-cap${s.kit ? '' : ' none'}">${s.kit ? `Файлы блоков: ${pc}% (${s.kit} из ${s.total})` : 'Файлы блоков не загружены'}</span>`;
      el.title = 'Сколько блоков проекта (ОБ, СОБ, СБ, OBC) уже имеют комплектацию из файла блока';
      c.insertBefore(el, foot);
    });
  }
  const baseRenderHome = window.renderHome;
  window.renderHome = function () { baseRenderHome(); homeBars(); };
  const baseLoadHome = window.loadHome;
  window.loadHome = async function () {
    await baseLoadHome();
    try { const s = await gas('getKitStats'); N.stats = s; homeBars(); } catch (e) { /* без полосок */ }
  };
  // главная могла открыться раньше, чем загрузился этот файл
  gas('getKitStats').then(s => { N.stats = s; if (APP.view === 'home') homeBars(); }).catch(() => {});

  /* ---------------- проект: полоска на карточке секции ---------------- */
  const baseSecCards = window.renderSectionCards;
  window.renderSectionCards = function () {
    baseSecCards();
    ensureKits();
    if (!kitsReady() || N.kits.err) return;
    const all = rowsOf(null);
    document.querySelectorAll('#pBody .scard[data-sec]').forEach(c => {
      const bl = all.filter(b => b.sec === c.dataset.sec && b.k), foot = c.querySelector('.pc-foot');
      if (!bl.length) return;
      const cnt = {ok: 0, diff: 0, nofile: 0, sob: 0};
      bl.forEach(b => { const s = stOf(b).st; if (s in cnt) cnt[s]++; });
      const t = bl.length, good = cnt.ok + cnt.sob;
      const el = document.createElement('span'); el.className = 'nv-bar';
      el.innerHTML = `<span class="nv-track"><i class="ok" style="width:${good * 100 / t}%"></i><i class="bad" style="width:${cnt.diff * 100 / t}%"></i></span>
        <span class="nv-cap${good + cnt.diff ? '' : ' none'}">${good + cnt.diff ? `сверено ${good} из ${t}${cnt.diff ? ` · расхождений ${cnt.diff}` : ''}${cnt.nofile ? ` · без файла ${cnt.nofile}` : ''}` : 'файлы блоков не загружены'}</span>`;
      c.insertBefore(el, foot);
    });
  };

  /* ---------------- переходы ---------------- */
  const baseOpenProject = window.openProject;
  window.openProject = function (key, section, opt) {
    opt = opt || {};
    N.page = null; N.pick = null; N.filter = 'all';
    N.floor = opt.floor || null; N.hl = (opt.q || '').toLowerCase();
    N.kits = {key: null, list: [], err: '', loading: false}; // комплектации могли поменяться в «Блоки (расшивка)»
    return baseOpenProject(key, section, opt);
  };
  const baseOpenSection = window.openSection;
  window.openSection = function (sec) { N.page = null; N.pick = null; N.floor = null; N.filter = 'all'; N.hl = ''; return baseOpenSection(sec); };
  const back = $('#pBack'), baseBack = back.onclick;
  back.onclick = async () => {
    if (N.page != null) { N.page = null; window.renderProject(); window.scrollTo(0, 0); return; }
    if (APP.section) { N.pick = null; N.floor = null; N.hl = ''; }
    return baseBack();
  };

  /* ---------------- вид секции ---------------- */
  const baseRender = window.renderProject;
  window.renderProject = function () {
    const D = APP.data;
    const inBlocks = !!(D && APP.section && APP.tab === 'blocks');
    const floors = inBlocks && N.mode === 'floors' && !APP.edit;
    if (inBlocks && N.page != null && !APP.edit) { ensureKits(); return renderPage(); }
    N.page = null;
    baseRender();
    if (D && APP.section) $('#pTabs').hidden = false;
    modeSwitch(inBlocks);
    ['#pQ', '#pCount'].forEach(id => { if ($(id)) $(id).hidden = floors; });
    if ($('#pPart') && floors) $('#pPart').hidden = true;
    if (!inBlocks) return;
    $('#pBack').textContent = '← Секции';
    if (floors) { ensureKits(); renderFloors(); }
  };
  function modeSwitch(show) {
    let m = $('#pMode');
    if (!m) {
      m = document.createElement('span'); m.id = 'pMode';
      $('#pTools').insertBefore(m, $('#pTools').firstChild);
      m.addEventListener('click', async e => {
        const b = e.target.closest('[data-mode]'); if (!b || b.dataset.mode === N.mode) return;
        if (b.dataset.mode === 'floors' && typeof confirmLeaveEdit === 'function' && !await confirmLeaveEdit()) return;
        N.mode = b.dataset.mode; store('spr.secMode', N.mode); window.renderProject();
      });
    }
    m.hidden = !show;
    if (!show) return;
    const cur = APP.edit ? 'table' : N.mode;
    m.innerHTML = [['floors', 'По этажам'], ['table', 'Таблица']].map(([v, t]) => `<button class="btn small${cur === v ? ' primary' : ''}" data-mode="${v}">${t}</button>`).join('');
  }

  function crumbs(list) {
    return `<div class="nv-crumbs">${list.map((c, i) => i === list.length - 1 ? `<b>${esc(c[0])}</b>` : `<a data-nav="${c[1]}">${esc(c[0])}</a>`).join('<span class="sep">›</span>')}</div>`;
  }
  const dots = list => `<span class="nv-dots">${list.map(b => `<i class="nv-dot ${stOf(b).st}"></i>`).join('')}</span>`;

  function renderFloors() {
    const D = APP.data, sec = APP.section, body = $('#pBody');
    const bl = rowsOf(sec);
    if (!bl.length) { body.innerHTML = '<div class="empty">В этой секции нет блоков.</div>'; return; }
    const fls = [...new Set(bl.map(b => b.fl))].sort((a, b) => nat(b, a));
    if (!fls.includes(N.floor)) N.floor = fls.slice().reverse().find(f => f !== '00') || fls[0];
    const onFl = bl.filter(b => b.fl === N.floor).sort((a, b) => nat(a.pos, b.pos) || nat(a.name, b.name));
    // сводка по секции
    const chk = bl.filter(b => b.k), cnt = {ok: 0, diff: 0, nofile: 0, sob: 0};
    chk.forEach(b => { const s = stOf(b).st; if (s in cnt) cnt[s]++; });
    let h = crumbs([['Проекты', 'home'], [D.project.name, 'proj'], [`Секция ${sec}`, 'sec'], [`${N.floor === '00' ? 'Ниже 00' : 'Этаж ' + N.floor}`, '']]);
    h += `<div class="nv-sum">`;
    if (!kitsReady()) h += 'Загружаю комплектации блоков…';
    else if (N.kits.err) h += `<span class="nv-b nofile">${esc(N.kits.err)}</span>`;
    else h += `Сверка с файлами блоков: <b style="color:var(--ink)">${cnt.ok + cnt.sob} из ${chk.length}</b>${cnt.diff ? ` · <span class="nv-b diff">расхождений ${cnt.diff}</span>` : ''}${cnt.nofile ? ` · без файла блока ${cnt.nofile}` : ''}`;
    h += ` <button class="btn small" data-blk="1" title="Загрузить PDF блоков, посмотреть все марки и сверку секции таблицей">🧩 Блоки (расшивка)</button></div>`;
    // этажи
    h += `<div class="nv-floors">${fls.map(f => { const fb = bl.filter(b => b.fl === f);
      return `<button class="nv-fl${f === N.floor ? ' on' : ''}" data-fl="${esc(f)}"><b>${esc(f)}</b><span>${floorLabel(f)} · ${fb.length} бл.</span>${dots(fb)}</button>`; }).join('')}</div>`;
    // этаж: фильтры
    const n = st => onFl.filter(b => st === 'sob' ? kindOf(b) === 'sob' : stOf(b).st === st).length;
    const i = fls.indexOf(N.floor), up = fls[i - 1], down = fls[i + 1];
    h += `<div class="nv-bar2"><h2>${N.floor === '00' ? 'Ниже 00' : 'Этаж ' + esc(N.floor)}</h2>
      ${[['all', `Все ${onFl.length}`], ['sob', `СОБ / СБ / OBC ${n('sob')}`], ['diff', `Расхождения ${n('diff')}`], ['nofile', `Нет файла ${n('nofile')}`]]
        .map(([f, t]) => `<button class="btn small${N.filter === f ? ' primary' : ''}" data-flt="${f}">${t}</button>`).join('')}
      <span style="flex:1"></span>
      ${down ? `<button class="btn small" data-fl="${esc(down)}">◀ ${down === '00' ? 'Ниже 00' : 'Этаж ' + esc(down)}</button>` : ''}
      ${up ? `<button class="btn small" data-fl="${esc(up)}">Этаж ${esc(up)} ▶</button>` : ''}</div>`;
    const shown = onFl.filter(b => N.filter === 'all' || (N.filter === 'sob' ? kindOf(b) === 'sob' : stOf(b).st === N.filter));
    if (N.hl && N.pick == null) { const m = onFl.filter(b => hit(b)); if (m.length === 1) N.pick = m[0].id; }
    const pick = onFl.find(b => b.id === N.pick) || null;
    if (!pick) N.pick = null;
    h += `<div class="nv-wrap${pick ? ' with' : ''}"><div><div class="nv-tiles">`;
    h += shown.map(b => tile(b, pick)).join('') || '<div class="nv-empty">Нет блоков с таким признаком.</div>';
    h += `</div>${legend()}</div>${pick ? `<div class="nv-side">${sideCard(pick)}</div>` : ''}</div>`;
    body.innerHTML = h;
  }
  const hit = b => N.hl && [b.name, b.uid, b.uname, b.pns, b.vsp].some(v => String(v || '').toLowerCase().includes(N.hl));
  function tile(b, pick) {
    const s = stOf(b).st, kd = kindOf(b);
    const sub = [b.pns, b.vsp, b.npk].filter(Boolean).join(' · ') || (kd === 'sob' ? kindName(b) + ': комплектация в файле блока' : '—');
    return `<button class="nv-tile ${kd}${pick && pick.id === b.id ? ' on' : ''}${hit(b) ? ' hl' : ''}" data-pick="${b.id}" title="${esc(b.name)} — ${esc(ST[s])}">
      <span class="t1"><span>поз. ${esc(b.pos || '—')}${b.ed.length ? ' <span class="ed" title="Исправлено вручную">✎</span>' : ''}</span><i class="nv-dot ${s}"></i></span>
      <span class="t2">${esc(shortName(b.name))}</span><span class="t3">${esc(sub)}</span></button>`;
  }
  const legend = () => `<div class="nv-leg"><span><i class="nv-sw"></i>ОБ</span><span><i class="nv-sw sob"></i>СОБ / СБ / OBC</span><span><i class="nv-sw u"></i>вариант U</span><span><i class="nv-sw other"></i>марка не распознана</span>
    <span><i class="nv-dot ok"></i>сверено</span><span><i class="nv-dot diff"></i>расхождение</span><span><i class="nv-dot nofile"></i>нет файла блока</span><span><i class="nv-dot sob"></i>СОБ / СБ / OBC: из файла</span></div>`;

  /* то, что берётся из файла блока: строки сверки и комплектация */
  const fams = [['pns', 'ПНС'], ['vsp', 'ВСП'], ['npk', 'НПК']];
  function kitRows(b) {
    const kit = b.k && kitOf(b.k.core);
    if (!kit) return null;
    const exp = P.expectedKit(kit, b.k.u);
    return kit.items.map(x => ({...x, on: x.kind === 'd' || exp.includes(x)}));
  }
  function samePlaces(b) {
    if (!b.k) return [];
    const all = rowsOf(null).filter(x => x.k && x.k.core === b.k.core), by = new Map();
    all.forEach(x => { const g = by.get(x.sec) || by.set(x.sec, []).get(x.sec); g.push(x); });
    return [...by.entries()].sort((a, c) => nat(a[0], c[0])).map(([sec, list]) => ({sec, list: list.sort((a, c) => nat(a.fl, c.fl) || nat(a.pos, c.pos))}));
  }
  function sideCard(b) {
    const c = stOf(b), kr = kitRows(b), kit = b.k && kitOf(b.k.core);
    let h = `<div class="nv-card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
      <div><div class="nv-lab">Блок · ${b.fl === '00' ? 'ниже 00' : 'этаж ' + esc(b.fl)} · поз. ${esc(b.pos || '—')}</div><div class="nv-mark">${esc(b.name)}</div></div>
      <button class="nv-x" data-close="1" aria-label="Закрыть">✕</button></div>
      <div class="nv-kv"><div><div class="nv-lab">Уникальный номер</div><span class="v">${esc(b.uid || '—')}</span></div><div><div class="nv-lab">Тип</div>${esc(kindName(b))}</div>
      <div><div class="nv-lab">ПНС (КЖ2)</div><span class="v">${esc(b.pns || '—')}</span></div><div><div class="nv-lab">ВСП (КЖ2)</div><span class="v">${esc(b.vsp || '—')}</span></div>
      ${b.npk ? `<div><div class="nv-lab">НПК (КЖ2)</div><span class="v">${esc(b.npk)}</span></div>` : ''}</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="nv-lab">Сверка с файлом блока</span>${badge(c.st)}</div>`;
    if (c.why && c.why.length) h += `<div class="nv-why">${c.why.map(esc).join('<br>')}${isEd() && b.id ? `<div style="margin-top:6px"><button class="btn small" data-take="${b.id}">Взять из блока</button></div>` : ''}</div>`;
    if (kr) {
      h += `<div><div class="nv-lab" style="margin-bottom:4px">Комплектация (из файла блока)</div><table class="grid"><thead><tr><th>Марка</th><th>Наименование</th><th class="num">Кол.</th></tr></thead><tbody>`;
      h += kr.filter(x => x.on && x.kind === 'a').map(x => `<tr><td class="mono">${esc(x.m)}</td><td>${esc(x.name)}</td><td class="num">${x.qty}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">—</td></tr>';
      h += '</tbody></table></div>';
      const nd = kr.filter(x => x.kind === 'd').length;
      h += `<div class="small muted">${nd ? `и деталей: ${nd} · ` : ''}файл: ${esc((kit.files || []).join(', ') || '—')} · ${esc(fmtAt(kit.at))}</div>`;
    } else if (b.k && kitsReady() && !N.kits.err) h += `<div class="nv-empty">Файл блока для марки <b class="mono">${esc(b.k.core)}</b> ещё не загружен.</div>`;
    const sp = samePlaces(b), n = sp.reduce((a, g) => a + g.list.length, 0);
    if (n > 1) h += `<div class="small muted">Та же марка в проекте: ${sp.map(g => `секция ${esc(g.sec)} — ${[...new Set(g.list.map(x => x.fl))].join(', ')}`).join('; ')} (${n} шт.)</div>`;
    h += `<div class="acts"><button class="btn small primary" data-page="${b.id}">Открыть карточку</button></div></div>`;
    return h;
  }

  /* ---------------- полная карточка блока ---------------- */
  function renderPage() {
    const D = APP.data, sec = APP.section, body = $('#pBody');
    const bl = rowsOf(sec), b = bl.find(x => x.id === N.page);
    $('#pTabs').hidden = true; $('#pTools').hidden = true;
    if (!b) { N.page = null; return window.renderProject(); }
    $('#pBack').textContent = `← ${b.fl === '00' ? 'Ниже 00' : 'Этаж ' + b.fl}`;
    const c = stOf(b), kr = kitRows(b), kit = b.k && kitOf(b.k.core), exp = c.exp || [];
    const onFl = bl.filter(x => x.fl === b.fl).sort((x, y) => nat(x.pos, y.pos) || nat(x.name, y.name)), i = onFl.indexOf(b);
    const prev = onFl[i - 1], next = onFl[i + 1];
    let h = crumbs([['Проекты', 'home'], [D.project.name, 'proj'], [`Секция ${sec}`, 'sec'], [b.fl === '00' ? 'Ниже 00' : `Этаж ${b.fl}`, 'fl'], [shortName(b.name), '']]);
    h += `<div class="nv-head"><h2>${esc(b.name)}</h2>${badge(c.st)}<span style="flex:1"></span>
      ${prev ? `<button class="btn small" data-page="${prev.id}">◀ поз. ${esc(prev.pos)}</button>` : ''}${next ? `<button class="btn small" data-page="${next.id}">поз. ${esc(next.pos)} ▶</button>` : ''}
      <button class="btn small" data-onfloor="${b.id}">Показать на этаже</button></div>`;
    h += `<div class="nv-tiles6">${[['Секция', b.sec], ['Этаж', b.fl], ['Расположение', b.pos || '—'], ['Уникальный номер', b.uid || '—'], ['Уникальное наименование', b.uname || '—'], ['Тип', KIND[kindOf(b)] + (b.k ? ' · ' + b.k.core : '')]]
      .map(([l, v]) => `<div class="nv-info"><div class="nv-lab">${esc(l)}</div><div class="v">${esc(v)}</div></div>`).join('')}</div>`;
    h += '<div class="nv-cols">';
    // сверка
    h += `<div class="nv-card"><h3>Сверка КЖ2 ↔ файл блока</h3>`;
    if (!b.k) h += `<div class="nv-empty">Марка этого блока не распознана, файл блока к нему не привязывается.</div>`;
    else if (!kitsReady()) h += `<div class="nv-empty">Загружаю комплектации…</div>`;
    else if (N.kits.err) h += `<div class="nv-empty">${esc(N.kits.err)}</div>`;
    else if (!kit) h += `<div class="nv-empty">Файл блока для марки <b class="mono">${esc(b.k.core)}</b> ещё не загружен.</div><div class="acts"><button class="btn small" data-blk="1">🧩 Загрузить файлы блоков</button></div>`;
    else if (b.k.sob) h += `<div class="nv-empty">${esc(kindName(b))}: в КЖ2 его комплектации нет, она берётся из файла блока (справа).</div>`;
    else {
      h += `<table class="grid"><thead><tr><th></th><th>КЖ2</th><th>Файл блока${b.k.u ? ' (U)' : ''}</th><th></th></tr></thead><tbody>`;
      for (const [f, t] of fams) {
        const e = K.famList(exp, f), have = [...new Set(P.tokens(b[f]))];
        if (f === 'npk' && !e.length && !have.length) continue;
        const ok = P.sameSet(e, have);
        h += `<tr${ok ? '' : ' style="background:var(--bad-weak)"'}><td>${t}</td><td class="mono">${esc(b[f] || '—')}</td><td class="mono">${esc(e.join(', ') || '—')}</td><td style="color:var(--${ok ? 'ok' : 'bad'})">${ok ? '✓' : '✕'}</td></tr>`;
      }
      h += '</tbody></table>';
      if (c.st === 'diff' && isEd() && b.id) h += `<div class="acts"><button class="btn small primary" data-take="${b.id}">Взять из блока</button><span class="small muted" style="align-self:center">запишется в справочник как ручная правка (в журнал)</span></div>`;
    }
    if (b.ed.length) h += `<div class="small muted">Исправлено вручную: ${esc(b.ed.map(f => ({name: 'наименование', pns: 'ПНС', vsp: 'ВСП', npk: 'НПК'}[f] || f)).join(', '))}${b.r._orig ? ` · в КЖ было «${esc(b.r._orig)}»` : ''}</div>`;
    h += '</div>';
    // комплектация
    h += `<div class="nv-card"><h3>Комплектация (лист «Комплектация блока»)</h3>`;
    if (!kr) h += `<div class="nv-empty">${!b.k ? '—' : kitsReady() && !N.kits.err ? 'Нет файла блока.' : '…'}</div>`;
    else {
      h += `<table class="grid"><thead><tr><th>Раздел</th><th>Марка</th><th>Наименование</th><th class="num">Кол.</th><th></th></tr></thead><tbody>`;
      h += kr.map(x => `<tr class="${x.on ? '' : 'off'}"><td>${x.kind === 'd' ? 'Детали' : 'Сборные'}</td><td class="mono">${esc(x.m)}</td><td>${esc(x.name)}</td><td class="num">${x.qty}</td><td class="small">${x.u ? (b.k.u ? 'вариант U' : 'только для (U)') : !x.on ? 'заменяется при (U)' : ''}</td></tr>`).join('');
      h += `</tbody></table><div class="small muted">Файл: ${esc((kit.files || []).join(', ') || '—')} · ${esc(fmtAt(kit.at))}${kit.who ? ' · ' + esc(kit.who) : ''}</div>`;
    }
    h += '</div></div><div class="nv-cols">';
    // та же марка
    h += `<div class="nv-card"><h3>Эта марка в проекте${b.k ? ` <span class="small muted mono">${esc(b.k.core)}</span>` : ''}</h3>`;
    const sp = samePlaces(b);
    if (!sp.length) h += `<div class="nv-empty">—</div>`;
    else {
      h += `<table class="grid"><thead><tr><th>Секция</th><th>Этажи</th><th>Шт.</th><th>Сверка</th></tr></thead><tbody>`;
      for (const g of sp) {
        const cnt = {}; g.list.forEach(x => { const s = stOf(x).st; cnt[s] = (cnt[s] || 0) + 1; });
        const fl = [...new Set(g.list.map(x => x.fl + (x.k.u ? '(U)' : '')))].join(', ');
        h += `<tr${g.sec === sec ? ' style="background:var(--accent-weak)"' : ''}><td><a data-gosec="${esc(g.sec)}" style="cursor:pointer;color:var(--accent)">${esc(g.sec)}</a></td><td>${esc(fl)}</td><td>${g.list.length}</td><td>${Object.entries(cnt).map(([s, k]) => `${badge(s)} ${k}`).join(' ')}</td></tr>`;
      }
      h += '</tbody></table>';
    }
    h += '</div>';
    // журнал
    const lg = N.logs[b.uid];
    h += `<div class="nv-card"><h3>Журнал ручных правок</h3><div class="nv-log" id="nvLog">${!b.uid ? '<span class="nv-empty">У блока нет уникального номера.</span>' : lg === undefined ? 'Загружаю…' : logHtml(lg)}</div></div>`;
    h += '</div>';
    body.innerHTML = h;
    if (b.uid && lg === undefined) {
      const key = APP.cur, uid = b.uid;
      gas('getBlockLog', key, uid).then(r => { N.logs[uid] = r; }).catch(e => { N.logs[uid] = {err: errText(e)}; })
        .finally(() => { if (N.page === b.id && APP.cur === key) { const el = $('#nvLog'); if (el) el.innerHTML = logHtml(N.logs[uid]); } });
    }
  }
  function logHtml(lg) {
    if (!lg) return '';
    if (lg.err) return `<span class="nv-empty">${esc(lg.err)}</span>`;
    if (!lg.length) return '<span class="nv-empty">Правок не было: всё как в КЖ.</span>';
    const F = {name: 'наименование', pns: 'ПНС', vsp: 'ВСП', npk: 'НПК', del: 'удалён'};
    return lg.map(x => `<div><span class="at">${esc(fmtAt(x.at))}</span> · ${esc(x.who || '—')} · ${esc(F[x.field] || x.field)}: <span class="mono">${esc(x.old_value || '—')}</span> → <span class="mono">${esc(x.new_value || '—')}</span></div>`).join('');
  }

  /* ---------------- клики ---------------- */
  $('#pBody').addEventListener('click', async e => {
    if (!APP.section || APP.tab !== 'blocks' || APP.edit) return;
    const t = e.target.closest('[data-fl],[data-flt],[data-pick],[data-close],[data-page],[data-onfloor],[data-take],[data-nav],[data-blk],[data-gosec]');
    if (!t) return;
    const d = t.dataset;
    if (d.fl !== undefined) { N.floor = d.fl; N.pick = null; return window.renderProject(); }
    if (d.flt) { N.filter = d.flt; return window.renderProject(); }
    if (d.pick) { N.pick = +d.pick === N.pick ? null : +d.pick; return window.renderProject(); }
    if (d.close) { N.pick = null; return window.renderProject(); }
    if (d.page) { N.page = +d.page; N.pick = +d.page; window.scrollTo(0, 0); return window.renderProject(); }
    if (d.onfloor) { const b = rowsOf(APP.section).find(x => x.id === +d.onfloor); N.page = null; if (b) { N.floor = b.fl; N.pick = b.id; } return window.renderProject(); }
    if (d.take) return take(+d.take);
    if (d.blk) return $('#pBlk') ? $('#pBlk').click() : K.openBlk(APP.cur, APP.section);
    if (d.gosec) { const b = rowsOf(APP.section).find(x => x.id === N.page), sec = d.gosec;
      N.page = null; N.pick = null; N.floor = null;
      if (sec !== APP.section) { baseOpenSection(sec); return; }
      if (b) N.floor = b.fl; return window.renderProject(); }
    if (d.nav !== undefined) {
      if (d.nav === 'home') { if (typeof confirmLeaveEdit === 'function' && !await confirmLeaveEdit()) return; return window.loadHome(); }
      if (d.nav === 'proj') { N.page = null; N.pick = null; N.floor = null; APP.section = null; window.scrollTo(0, 0); return window.renderProject(); }
      if (d.nav === 'sec') { N.page = null; N.pick = null; return window.renderProject(); }
      if (d.nav === 'fl') { N.page = null; return window.renderProject(); }
    }
  });
  /* «Взять из блока»: ПНС/ВСП/НПК из файла блока — обычная ручная правка справочника (как в 3.5) */
  async function take(id) {
    const b = rowsOf(APP.section).find(x => x.id === id); if (!b) return;
    const exp = (stOf(b).exp) || [], o = {id};
    fams.forEach(([f]) => { const v = K.famList(exp, f).join(', '); if (v !== b[f] && (v || b[f]) && !(f === 'npk' && !v)) o[f] = v; });
    if (Object.keys(o).length < 2) return;
    if (!await askUser(`Записать в справочник из файла блока ${b.name}:\n${fams.filter(([f]) => f in o).map(([f, t]) => `${t}: ${b[f] || '—'} → ${o[f] || '—'}`).join('\n')}\n\nЭто ручная правка: она попадёт в журнал правок и сохранится при повторной загрузке КЖ2.`)) return;
    busy(true, 'Сохраняю правку…', .5);
    try { await gas('editRows', {blocks: [o], items: []}); busy(false); }
    catch (err) { busy(false); await tellUser('Не удалось сохранить: ' + errText(err)); return; }
    const keep = {page: N.page, pick: N.pick, floor: N.floor};
    delete N.logs[b.uid];
    APP.loaded = false;
    await window.openProject(APP.cur, APP.section);
    Object.assign(N, keep);
    window.renderProject();
  }
})();
