/* =====================================================================
   Справочник проектов 3.5.0 — «Блоки (расшивка)»
   Файлы объёмных блоков (PDF): с листа «Комплектация блока» берётся «Спецификация комплектации блока».
   Комплектация хранится по марке без шифра и номера формы (таблица block_kits, SQL «3.5 Расшивка блоков.sql»).
   На одном экране проекта: марки и файлы, сверка ПНС/ВСП из КЖ2 с файлом блока, комплектация СОБ.
   Справочник блоков не меняется; «Взять из блока» исправляет ПНС/ВСП обычной ручной правкой (журнал правок).
   Подключается из db.js после app.js; пользуется его общими функциями (gas, busy, tellUser, loadPdfjs, extractItems…).
   ===================================================================== */
'use strict';
(function () {
  /* PARSE-START — разбор листа и марки (без обращения к странице; проверяется отдельно) */
  const LAT = window.toLatin || (s => String(s || ''));
  const CYR_LOOK = {'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'У': 'Y'};
  // марки на чертежах набраны вперемешку латиницей и похожими русскими буквами (BТ58, ВК58, PVT-02В)
  const markLat = s => String(s || '').replace(/[АВЕКМНОРСТХУ]/g, c => CYR_LOOK[c]).replace(/[а-яё]/gi, c => LAT(c));
  const BLOCK_TYPE = /(?<![A-Z])(BKU|BU|BT|BK|BC|PMK)(\d{2}.*)$/;
  // марка целиком, комплектация только из файла блока: СОБ (O.L.S, O.L.K, O.L.H и OBC ниже нуля), СБ (L.S, L.K, L.H и техкоридоры TK)
  const isSob = m => /O\.L\.[A-Z]|(^|-)L\.[KSH]-/.test(m);
  const TYPE_NAME = {ob: 'ОБ', sob: 'СОБ', sb: 'СБ'};
  /* Марка → ключ комплектации.
     1702-6BT58-1.01L-2 → 58-1.01L; 1702-6BK58-1.01L-2(U) → 58-1.01L, вариант U; СОБ — марка целиком: BU69.20-O.L.K-81A;
     СБ: BK54.27-L.S-06B, BT69.29-L.H-25B, 69.29.TK-L.S-67A → TK-LS-67A; СОБ ниже нуля: 1702-OBC59.25-3.C-04A → OBC59.25-3C-04A.
     t — тип: ob, sob, sb. sob: true — комплектация из файла без сверки с КЖ2 (СОБ, СБ). */
  function blockKey(name) {
    // «BU69.29-O.L.S.-84A» (лишняя точка на листе) = BU69.29-O.L.S-84A
    let s = markLat(name).replace(/\s+/g, '').toUpperCase().replace(/\.+-/g, '-');
    const u = /\(U\)$/.test(s) || /^(?:\d+-\d*)?BKU\d/.test(s);
    s = s.replace(/\(U\)$/, '').replace(/\([^)]*\)/g, '');
    const o = s.match(/(?<![A-Z])OBC(\d{2}.*)$/);
    if (o) return {core: 'OBC' + o[1].replace(/-(\d)\.([A-Z])-/g, '-$1$2-'), sob: true, u: false, t: 'sob'};
    const tk = s.match(/(?<![A-Z])TK-(.+)$/);
    if (tk) return {core: 'TK-' + tk[1].replace(/^([A-Z])\.([A-Z])-/, '$1$2-'), sob: true, u: false, t: 'sb'};
    const m = s.match(BLOCK_TYPE);
    if (!m) return null;
    if (/O\.L\.[A-Z]/.test(m[0])) return {core: m[0], sob: true, u: false, t: 'sob'};
    if (isSob(m[0])) return {core: m[0], sob: true, u: false, t: 'sb'};
    return {core: m[2].replace(/-\d+$/, ''), sob: false, u, t: 'ob'};
  }
  // семейство изделия: ПНС, ВСП, НПК — то, что в КЖ2 привязано к блоку; остальное — прочая комплектация
  const famOf = m => /^PN[UC]-/.test(m) ? 'pns' : /^PVT-/.test(m) ? 'vsp' : /^PNF-/.test(m) ? 'npk' : 'other';
  // строки текста листа: надписи на одной высоте, слева направо
  function lines(items) {
    const its = items.filter(i => i.o === 0).sort((a, b) => a.oy - b.oy || a.ox - b.ox);
    const out = [];
    for (const it of its) {
      const L = out[out.length - 1];
      if (L && Math.abs(it.oy - L.y) <= Math.max(1.5, Math.min(it.fs, L.fs) * 0.45)) L.items.push(it);
      else out.push({y: it.oy, fs: it.fs, items: [it]});
    }
    out.forEach(L => L.items.sort((a, b) => a.ox - b.ox));
    return out;
  }
  const lineText = (its, fs) => its.reduce((t, it, i) => {
    if (!i) return it.str;
    const gap = it.x0 - its[i - 1].x1;
    return t + (gap > fs * 0.15 || /\s$/.test(t) ? ' ' : '') + it.str;
  }, '').replace(/\s+/g, ' ').trim();
  const U_POS = /^["“”«»']*\s*U\s*["“”«»']*$/;
  const POS = /^(["“”«»']*\s*U\s*["“”«»']*|\d+(?:\.\d+)*|[A-Z]{1,3}-\d+)$/;
  const MARK = /^[A-Z]{1,4}(?:-[A-Z]{1,3})?-\d[\w.-]*$/;
  /* Разбор одного листа. Возвращает null, если на листе нет «Спецификации комплектации блока». */
  // в части PDF марка разбита пробелами: «PS- 12.2 A», «PL-29.13-01 B» → PS-12.2A, PL-29.13-01B
  // марка разбита пробелами или со строчными: «PS- 12.2 A», «Ps-S -42 A», «PL-29.13-01 B» → PS-12.2A, PS-S-42A, PL-29.13-01B
  const joinMark = t => t.replace(/\b([A-Za-z]{1,4}(?:-[A-Za-z]{1,3})?)\s*-\s*(?=\d)/g, '$1-')
    .replace(/\b([A-Za-z]{1,4}(?:-[A-Za-z]{1,3})?-\d[\w.-]*\d)\s([A-Za-z])(?=\s|$)/g, '$1$2')
    .replace(/\b[A-Za-z]{1,4}(?:-[A-Za-z]{1,3})?-\d[\w.-]*/g, w => w.toUpperCase());
  // наименование без повтора марки из столбца «Поз.» и без ГОСТ в начале: «PS-436А Панель PS-436А» → «Панель PS-436А»
  const cleanName = (name, m) => {
    let n = name.replace(/^(РК\s*)?ГОСТ\s*[\d.*-]+\s+/, '');
    const f = n.split(' ')[0];
    if (f && n.length > f.length && joinMark(markLat(f)).toUpperCase() === m) n = n.slice(f.length + 1);
    return n;
  };
  function parseKitPage(items) {
    const L = lines(items);
    const ti = L.findIndex(l => /Спецификация\s*комплектации/i.test(lineText(l.items, l.fs)));
    const isHead = l => { const t = lineText(l.items, l.fs); return /Поз/.test(t) && /Наименов/.test(t); };
    let hi = -1, tx, tfs;
    if (ti >= 0) {
      const title = L[ti];
      tx = (Math.min(...title.items.map(i => i.x0)) + Math.max(...title.items.map(i => i.x1))) / 2; tfs = title.fs;
      // шапка таблицы: «Поз.» … «Наименование» под заголовком
      for (let i = ti + 1; i < Math.min(L.length, ti + 6); i++) if (isHead(L[i])) { hi = i; break; }
    } else {
      // СБ (техкоридоры TK, кровельные блоки): таблица «Поз. … Наименование» с разделом «Панели» ниже
      hi = L.findIndex((l, i) => isHead(l) && L.slice(i + 1, i + 8).some(x => x.items.some(it => /^\s*Панели\s*$/i.test(it.str))));
      if (hi >= 0) { const nm = L[hi].items.find(i => /Наименов/.test(i.str)); tx = (nm.x0 + nm.x1) / 2; tfs = L[hi].fs; }
    }
    if (hi < 0) return null;
    // шапка в две строки («Кол-в / о», «Масса / ед.») — в СБ берём соседние строки шапки тоже
    const headIts = ti >= 0 ? L[hi].items : L.filter(l => Math.abs(l.y - L[hi].y) < L[hi].fs * 2).flatMap(l => l.items);
    const head = headIts.filter(i => Math.abs((i.x0 + i.x1) / 2 - tx) < Math.max(400, tfs * 60));
    const pad = L[hi].fs * 1.5;
    const posH = head.find(i => /Поз/.test(i.str)) || head[0];
    // таблица начинается со столбца «Поз.»: размеры чертежа левее (2200, 780…) в строки не попадают
    const xa = Math.max(Math.min(...head.map(i => i.x0)), posH.x0) - pad, xb = Math.max(...head.map(i => i.x1)) + pad * 4;
    const posX = posH.x1 + pad * .5;
    const res = {blocks: [], items: [], warn: []};
    let sect = 'a', lastY = L[hi].y, started = false;
    for (let i = hi + 1; i < L.length; i++) {
      const inT = l => l.items.filter(it => it.x0 >= xa && it.x1 <= xb);
      let its = inT(L[i]);
      // одна строка таблицы, набранная с небольшим сдвигом по высоте (марка и количество чуть ниже), — склеиваем
      while (its.length && i + 1 < L.length) {
        const nx = inT(L[i + 1]);
        if (!nx.length || Math.min(...nx.map(x => x.oy)) - Math.max(...its.map(x => x.oy)) >= L[hi].fs * 0.45) break;
        its = its.concat(nx); i++;
      }
      its.sort((a, b) => a.x0 - b.x0);
      if (!its.length) continue;
      if (started && L[i].y - lastY > L[i].fs * 6) break; // таблица кончилась
      lastY = L[i].y;
      const t = lineText(its, L[i].fs);
      if (!started && (/^(Масса|ед\.|е$|кг|Примечани)/i.test(t) || L[i].y - L[hi].y < L[hi].fs * 2)) continue; // вторая строка шапки
      if (/mΣ|Масса итого|^Масса (изделий|блока)|^Примечание:/i.test(t)) break;
      if (/^(Сборные единицы|Панели|Плиты)$/i.test(t) || /^Сборные единицы/i.test(t)) { sect = 'a'; started = true; continue; }
      if (/^(Детали|Стандартные изделия)/i.test(t)) { sect = 'd'; started = true; continue; }
      if (/^Материал/i.test(t)) { sect = 'm'; started = true; continue; }
      started = true;
      if (sect === 'm') continue;
      // позиция — надписи левее границы столбца «Поз.»
      const posIts = its.filter(it => it.x1 <= posX), rest = its.filter(it => it.x1 > posX);
      let pos = lineText(posIts, L[i].fs), body = lineText(rest, L[i].fs);
      if (!posIts.length) { const m = t.match(/^(\S+)\s+(.*)$/); if (m && POS.test(markLat(m[1]))) { pos = m[1]; body = m[2]; } }
      const u = U_POS.test(pos);
      if (/(^|\s)Блок(\s|$)/i.test(body)) {
        const tail = body.replace(/^.*?Блок\s*/i, '').replace(/\([^)]*\)/g, ' ').trim().split(/\s+/);
        const parts = [];
        for (const w of tail) { if (/^[\d.,]+$/.test(w) || w === '-') break; parts.push(w); }
        const mk = markLat(parts.join('')).toUpperCase();
        if (mk) res.blocks.push(mk);
        continue;
      }
      // обозначение (0722-STO.MDX-PN, ГОСТ …) и скобки не нужны: остаётся наименование, марка, количество
      const clean = markLat(body).replace(/\b\d{3,4}-[A-Z]+\.[\w.-]+/g, ' ').replace(/(РК\s*)?(ГОСТ|СП|СТ)\s*(РК\s*)?[\d\w.\-:\\/*]+/g, ' ')
        .replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
      // в части PDF марка разбита пробелами: «PS- 12.2 A», «PL-29.13-01 B» → PS-12.2A, PL-29.13-01B
      const words = joinMark(clean).split(' ');
      const mi = words.findIndex(w => MARK.test(w));
      if (mi < 0) { // без марки (перегородка 25 и т. п.): не берём, но показываем при загрузке
        if (sect === 'a' && /[A-Za-zА-Яа-я]{3}/.test(body)) res.warn.push(`строка без распознанной марки не взята: «${body.replace(/[\x00-\x1f]/g, '').trim()}»`);
        continue;
      }
      const m = words[mi];
      const q = words.slice(mi + 1).find(w => /^\d+$/.test(w));
      const name = joinMark(body.replace(/[\x00-\x1f]/g, '')).replace(/\s+[\d.,]+(\s+[\d.,]+)*(\s+\S{1,2})?$/, '').replace(/^\S*-STO\.\S+\s+/, '').trim();
      res.items.push({m, name: cleanName(name, m), qty: q ? +q : 1, kind: sect === 'd' ? 'd' : 'a', u});
    }
    if (!res.blocks.length) { // СБ: строки «Блок» нет — марка из надписи листа («Техкоридор сборный TK-LH-23», штамп)
      const found = new Set();
      for (const l of L) for (const w of joinMark(markLat(lineText(l.items, l.fs))).toUpperCase().match(/(?<![A-Z])(?:TK-[A-Z.]+-[\w.]*\d[A-Z]?|(?:BKU|BU|BT|BK|BC|PMK|OBC)\d{2}[\w.-]*\d[A-Z]?)/g) || []) {
        const k = blockKey(w); if (k && k.t !== 'ob') found.add(w);
      }
      res.blocks = [...found];
    }
    if (!res.blocks.length) res.warn.push('Не найдена строка «Блок …» в спецификации.');
    return res;
  }
  /* Ожидаемая комплектация блока: обычная или вариант U (позиции «U» заменяют позиции того же семейства) */
  function expectedKit(kit, u) {
    const a = (kit.items || []).filter(x => x.kind === 'a');
    const base = a.filter(x => !x.u), alt = a.filter(x => x.u);
    if (!u || !alt.length) return base;
    const fams = new Set(alt.map(x => famOf(x.m)));
    return base.filter(x => !fams.has(famOf(x.m)) || famOf(x.m) === 'other').concat(alt);
  }
  const tokens = s => String(s || '').split(/[,;\s]+/).map(x => markLat(x).toUpperCase().replace(/\([^)]*\)/g, '')).filter(Boolean).sort();
  const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  window.BLK_PARSE = {TYPE_NAME, blockKey, parseKitPage, expectedKit, famOf, tokens, sameSet, isSob, markLat};
  /* PARSE-END */

  /* ---------------- экран ---------------- */
  const P = window.BLK_PARSE;
  const el = id => document.getElementById(id);
  const isEd = () => typeof canEdit === 'function' && canEdit();
  const B = {key: null, kits: [], sec: null, filter: 'all', err: '', allMarks: false};
  const css = document.createElement('style');
  css.textContent = `#blkView main{max-width:1500px;margin:0 auto}
#blkView h2{font-size:16px;margin:22px 0 8px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
#blkView h2 .sub{font-size:13px;font-weight:400;color:var(--muted,#68716d)}
.bk-stats{display:flex;gap:10px;flex-wrap:wrap;margin:4px 0 6px}
.bk-stat{background:#fff;border:1px solid var(--line,#d9ddd9);border-radius:12px;padding:10px 14px;min-width:150px}
.bk-stat b{display:block;font-size:22px;line-height:1.15;font-variant-numeric:tabular-nums}.bk-stat span{font-size:12.5px;color:var(--muted,#68716d)}
.bk-stat.ok b{color:#2e7d4f}.bk-stat.warn b{color:#a66300}.bk-stat.bad b{color:#b3261e}
.bk-b{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;white-space:nowrap}
.bk-ok{background:#e3f1e8;color:#2e7d4f}.bk-warn{background:#fbf0dd;color:#a66300}.bk-bad{background:#fbe7e5;color:#b3261e}.bk-info{background:#e6eefc;color:#3b5ba8}.bk-mute{background:#eceeeb;color:#444}
#blkView table.grid th{top:var(--hdr-h,57px)}#blkDlg table.grid th{position:static}
#blkView table.grid td{white-space:nowrap}#blkView table.grid td.wrap{white-space:normal;min-width:180px}
#blkView table.grid td.mono{font-family:var(--mono,monospace);font-size:12.5px}
#blkView tr.bk-diff td{background:#fdf6f5}
.bk-why{font-size:12px;color:#b3261e;margin-top:2px;white-space:normal}
.bk-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 8px}
.bk-chips button{border:1px solid var(--line,#d9ddd9);background:#fff;border-radius:999px;padding:4px 12px;cursor:pointer;font:inherit;font-size:13px}
.bk-chips button.on{background:var(--accent,#1f5f8b);border-color:var(--accent,#1f5f8b);color:#fff}
.bk-chips select{border:1px solid var(--line,#d9ddd9);border-radius:8px;padding:4px 8px;background:#fff;font:inherit;font-size:13px}
.bk-note{background:#f1f5f9;border-radius:10px;padding:10px 14px;margin:6px 0 10px;font-size:13px;color:#334155;line-height:1.5}
#blkDlg{position:fixed;inset:0;background:rgba(15,23,42,.35);display:none;align-items:center;justify-content:center;z-index:210;padding:16px}
#blkDlg.on{display:flex}
#blkDlg .box{background:#fff;border-radius:12px;max-width:980px;width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(15,23,42,.25)}
#blkDlg .hd{padding:18px 22px 6px}#blkDlg .hd h3{margin:0 0 4px;font-size:17px}
#blkDlg .bd{padding:6px 22px;overflow:auto;flex:1}#blkDlg .bd h4{margin:14px 0 6px;font-size:14px}
#blkDlg .ft{display:flex;gap:8px;justify-content:flex-end;padding:12px 22px 16px;border-top:1px solid var(--line2,#eceeeb)}
#blkDlg table.grid{font-size:13px}#blkDlg tr.u td{background:#fbf0dd}
#blkDlg .wn{background:#fbf0dd;border-radius:8px;padding:8px 12px;margin:10px 0;font-size:13px;line-height:1.5}`;
  document.head.appendChild(css);

  const view = document.createElement('div');
  view.id = 'blkView'; view.className = 'view-wrap'; view.hidden = true;
  view.innerHTML = `<header class="top">
    <button class="btn back" id="bkBack">← Проект</button>
    <div><h1>Блоки (расшивка)</h1><div class="sub" id="bkSub"></div></div>
    <div class="spacer"></div>
    <button class="btn" id="bkReload" title="Загрузить заново комплектации и справочник">⟳ Обновить</button>
    <button class="btn primary" id="bkUpload" title="PDF объёмных блоков: берётся лист «Комплектация блока»">⇪ Загрузить файлы блоков</button>
    <input type="file" id="bkFiles" accept=".pdf,application/pdf" multiple hidden>
  </header>
  <main id="bkBody"></main>`;
  const pv = el('projView');
  pv.parentNode.insertBefore(view, pv.nextSibling);
  const dlg = document.createElement('div');
  dlg.id = 'blkDlg'; dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true');
  dlg.innerHTML = '<div class="box"><div class="hd"></div><div class="bd"></div><div class="ft"></div></div>';
  document.body.appendChild(dlg);

  // кнопка на странице проекта
  const pb = document.createElement('button');
  pb.className = 'btn'; pb.id = 'pBlk'; pb.textContent = '🧩 Блоки (расшивка)';
  pb.title = 'Комплектация блоков из их PDF: сверка с КЖ2 и комплектация СОБ и СБ';
  el('pXlsx').parentNode.insertBefore(pb, el('pXlsx'));
  pb.onclick = async () => { if (typeof confirmLeaveEdit === 'function' && !await confirmLeaveEdit()) return; openBlk(APP.cur, APP.section); };

  const baseSetView = window.setView;
  window.setView = function (v) {
    view.hidden = v !== 'blk';
    if (v !== 'blk') return baseSetView(v);
    ['homeView', 'projView', 'toolView', 'ctlView'].forEach(id => { if (el(id)) el(id).hidden = true; });
    APP.view = 'blk';
    window.scrollTo(0, 0);
  };
  el('bkBack').onclick = () => openProject(B.key, B.sec || undefined);
  el('bkReload').onclick = () => openBlk(B.key, B.sec, true);
  el('bkUpload').onclick = () => { if (!isEd()) { tellUser('Загружать файлы может только редактор.'); return; } el('bkFiles').click(); };
  el('bkFiles').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) uploadFiles(f); };

  async function openBlk(key, sec, reload) {
    B.key = key; B.err = '';
    setView('blk');
    el('bkUpload').hidden = !isEd();
    el('bkBody').innerHTML = '<div class="empty">Загружаю…</div>';
    try {
      if (reload || !APP.data || !APP.data.project || APP.data.project.key !== key) APP.data = await gas('getProject', key);
      B.kits = await gas('getBlockKits', key);
    } catch (e) { B.kits = []; B.err = errText(e); }
    const secs = (APP.data && APP.data.sections || []).map(s => s.section);
    B.sec = sec && secs.includes(sec) ? sec : B.sec && secs.includes(B.sec) ? B.sec : secs[0] || null;
    render();
  }

  /* блоки справочника проекта с ключом комплектации */
  function dirBlocks() {
    const D = APP.data; if (!D) return [];
    const h = D.blocks.head, ix = n => h.indexOf(n);
    const [iS, iF, iP, iN, iU, iPn, iV, iNp] = ['Секция', 'Этаж', 'Расположение', 'Наименование блока', 'Уникальный номер', 'ПНС', 'ВСП', 'НПК'].map(ix);
    return D.blocks.rows.map(r => ({r, id: r._id, sec: r[iS], fl: r[iF], pos: r[iP], name: r[iN], uid: r[iU], pns: r[iPn], vsp: r[iV], npk: r[iNp], k: P.blockKey(r[iN])}));
  }
  const kitOf = core => B.kits.find(k => k.core === core);
  const tnc = core => P.TYPE_NAME[(P.blockKey(core) || {}).t || 'ob'];
  const kitStr = (list, withQty = true) => list.map(x => x.m + (withQty && x.qty > 1 ? ' ×' + x.qty : '')).join(' · ');
  const famList = (list, f) => [...new Set(list.filter(x => P.famOf(x.m) === f).map(x => x.m))].sort();
  /* сверка строки справочника с файлом блока */
  const check = b => checkWith(b, B.kits);
  function checkWith(b, kits) {
    if (!b.k) return {st: 'skip'};
    const kit = kits.find(k => k.core === b.k.core);
    if (!kit) return {st: 'nofile'};
    const exp = P.expectedKit(kit, b.k.u);
    if (b.k.sob) return {st: 'sob', exp};
    const why = [];
    const cmp = (f, t, have) => {
      const e = famList(exp, f), h = [...new Set(P.tokens(have))];
      if (!e.length && !h.length) return;
      if (!P.sameSet(e, h)) why.push(`${t}: в КЖ2 ${h.join(', ') || '—'}, в блоке ${e.join(', ') || '—'}`);
    };
    cmp('pns', 'ПНС', b.pns); cmp('vsp', 'ВСП', b.vsp);
    if (famList(exp, 'npk').length || b.npk) cmp('npk', 'НПК', b.npk);
    return {st: why.length ? 'diff' : 'ok', exp, why};
  }
  // для экрана этажей и карточки блока (nav.js, 3.6)
  window.BLK = {check: checkWith, famList, kitStr, openBlk: (key, sec) => openBlk(key, sec)};

  function render() {
    const D = APP.data, body = el('bkBody');
    if (!D) { body.innerHTML = `<div class="pc-err">${esc(B.err || 'Нет данных проекта.')}</div>`; return; }
    const p = D.project;
    el('bkSub').textContent = `${p.name} · шифр ${p.key}`;
    const all = dirBlocks();
    const checked = all.map(b => ({...b, c: check(b)}));
    // марки проекта: из справочника и из загруженных файлов
    const M = new Map();
    for (const b of checked) {
      if (!b.k) continue;
      const m = M.get(b.k.core) || {core: b.k.core, sob: b.k.sob, types: new Set(), n: 0, ok: 0, diff: 0};
      const t = (markLat(b.name).toUpperCase().match(/(?<![A-Z])(BKU|BU|BT|BK|BC|PMK)\d/) || [])[1];
      if (t) m.types.add(t + (b.k.u ? '(U)' : ''));
      m.n++; if (b.c.st === 'ok') m.ok++; if (b.c.st === 'diff') m.diff++;
      M.set(b.k.core, m);
    }
    for (const k of B.kits) if (!M.has(k.core)) M.set(k.core, {core: k.core, sob: k.sob, types: new Set(), n: 0, ok: 0, diff: 0});
    const marks = [...M.values()].sort((a, b) => (a.sob - b.sob) || natural(a.core, b.core));
    const withKit = marks.filter(m => kitOf(m.core) && m.n).length, noKit = marks.filter(m => !kitOf(m.core)).length;
    const nDiff = checked.filter(b => b.c.st === 'diff').length;
    let h = B.err ? `<div class="pc-err" style="margin-top:12px">${esc(B.err)}</div>` : '';
    h += `<div class="bk-stats" style="margin-top:14px">
      <div class="bk-stat"><b>${marks.filter(m => m.n).length}</b><span>марок блоков в КЖ2 проекта</span></div>
      <div class="bk-stat ok"><b>${withKit}</b><span>с комплектацией из файла</span></div>
      <div class="bk-stat warn"><b>${noKit}</b><span>без файла блока</span></div>
      <div class="bk-stat ${nDiff ? 'bad' : 'ok'}"><b>${nDiff}</b><span>строк с расхождением ПНС/ВСП</span></div></div>`;

    // 1. марки и файлы
    h += `<h2>1. Марки и файлы блоков <span class="sub">комплектация с листа «Комплектация блока»; номер формы (-1, -2) не влияет</span></h2>`;
    h += `<table class="grid"><thead><tr><th>Марка</th><th>В КЖ2</th><th>Комплектация</th><th>Вариант U</th><th>Детали</th><th>Файлы</th><th>Сверка с КЖ2</th>${isEd() ? '<th></th>' : ''}</tr></thead><tbody>`;
    // марки без файла — свёрнуты, чтобы сверка была видна сразу
    const shown = B.allMarks ? marks : marks.filter(m => kitOf(m.core));
    for (const m of shown) {
      const k = kitOf(m.core), a = k ? k.items.filter(x => x.kind === 'a') : [];
      const base = a.filter(x => !x.u), alt = a.filter(x => x.u), det = k ? k.items.filter(x => x.kind === 'd') : [];
      const files = k ? (k.files || []) : [];
      const st = !k ? '<span class="bk-b bk-warn">нет файла</span>' : !m.n ? '<span class="bk-b bk-mute">нет в КЖ2</span>'
        : m.sob ? `<span class="bk-b bk-info">${tnc(m.core)}</span>` : m.diff ? `<span class="bk-b bk-bad">расхождений: ${m.diff}</span>` : `<span class="bk-b bk-ok">совпадает: ${m.ok}</span>`;
      h += `<tr><td class="mono"><b>${esc(m.core)}</b>${m.sob ? ` <span class="bk-b bk-info">${tnc(m.core)}</span>` : ''}</td><td>${esc([...m.types].sort().join(', ') || '—')}${m.n ? ` <span class="muted small">· ${m.n} шт.</span>` : ''}</td>
        <td class="mono wrap">${esc(kitStr(base)) || '<span class="muted">—</span>'}</td><td class="mono wrap">${esc(kitStr(alt)) || '<span class="muted">—</span>'}</td>
        <td class="mono wrap muted">${esc(kitStr(det))}</td><td class="wrap small" title="${esc(files.join('\n'))}">${files.length ? esc(files.length === 1 ? files[0] : files.length + ' файла') + `<br><span class="muted">${esc(fmtAt(k.at))}${k.who ? ' · ' + esc(k.who) : ''}</span>` : ''}</td>
        <td>${st}</td>${isEd() ? `<td>${k ? `<button class="btn small" data-kdel="${esc(m.core)}" title="Удалить комплектацию этой марки">✕</button>` : ''}</td>` : ''}</tr>`;
    }
    if (!marks.length) h += `<tr><td colspan="8" class="muted">В справочнике проекта нет объёмных блоков. Сначала загрузите КЖ2.</td></tr>`;
    else if (noKit) h += `<tr><td colspan="8"><button class="btn small" id="bkAllMarks">${B.allMarks ? 'Скрыть марки без файла' : `Показать марки без файла блока (${noKit})`}</button>${!B.allMarks && !shown.length ? ' <span class="muted small">Файлы блоков ещё не загружены.</span>' : ''}</td></tr>`;
    h += '</tbody></table>';

    // 2. сверка с КЖ2 по секции
    const secs = (D.sections || []).map(s => s.section);
    const inSec = checked.filter(b => b.sec === B.sec);
    const ob = inSec.filter(b => b.k && !b.k.sob), sob = inSec.filter(b => b.k && b.k.sob);
    const cnt = st => ob.filter(b => b.c.st === st).length;
    h += `<h2>2. Сверка ПНС/ВСП с КЖ2 <span class="sub">что на кладочном плане ↔ что в файле блока</span></h2>
      <div class="bk-chips"><label class="small muted">Секция <select id="bkSec">${secs.map(s => `<option${s === B.sec ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      ${[['all', `Все · ${ob.length}`], ['diff', `Расхождения · ${cnt('diff')}`], ['nofile', `Нет файла блока · ${cnt('nofile')}`], ['ok', `Совпадает · ${cnt('ok')}`]]
        .map(([f, t]) => `<button data-f="${f}" class="${B.filter === f ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    const rows = ob.filter(b => B.filter === 'all' || b.c.st === B.filter);
    if (!ob.length) h += `<div class="empty">В секции нет объёмных блоков для сверки.</div>`;
    else {
      h += `<table class="grid"><thead><tr><th class="num">Этаж</th><th class="num">Поз.</th><th>Наименование блока</th><th>ПНС (КЖ2)</th><th>ВСП (КЖ2)</th><th>По файлу блока</th><th>Сверка</th>${isEd() ? '<th></th>' : ''}</tr></thead><tbody>`;
      for (const b of rows) {
        const c = b.c, exp = c.exp || [];
        const st = c.st === 'ok' ? '<span class="bk-b bk-ok">совпадает</span>' : c.st === 'diff' ? '<span class="bk-b bk-bad">расхождение</span>' : '<span class="bk-b bk-warn">нет файла блока</span>';
        const pv = [...famList(exp, 'pns'), ...famList(exp, 'vsp'), ...famList(exp, 'npk')].join(' · ');
        h += `<tr class="${c.st === 'diff' ? 'bk-diff' : ''}"><td class="num">${esc(b.fl)}</td><td class="num">${esc(b.pos)}</td><td class="mono">${esc(b.name)}</td><td class="mono">${esc(b.pns)}</td><td class="mono">${esc(b.vsp)}</td>
          <td class="mono">${esc(pv)}${c.exp && b.k.u ? ' <span class="muted small">(U)</span>' : ''}</td><td>${st}${c.why && c.why.length ? c.why.map(w => `<div class="bk-why">${esc(w)}</div>`).join('') : ''}</td>
          ${isEd() ? `<td>${c.st === 'diff' && b.id ? `<button class="btn small" data-take="${b.id}" title="Записать ПНС/ВСП из файла блока в справочник (ручная правка, в журнал правок)">Взять из блока</button>` : ''}</td>` : ''}</tr>`;
      }
      if (!rows.length) h += `<tr><td colspan="8" class="muted">Нет строк с таким признаком.</td></tr>`;
      h += '</tbody></table>';
      if (cnt('diff') > 1 && isEd() && B.filter !== 'nofile' && B.filter !== 'ok') h += `<p><button class="btn small" id="bkTakeAll">Взять из блока для всех расхождений секции (${cnt('diff')})</button></p>`;
    }
    const skipped = inSec.filter(b => !b.k).length;
    if (skipped) h += `<p class="small muted">Марка не распознана, не сверяются: ${skipped} строк.</p>`;

    // 3. СОБ и СБ
    h += `<h2>3. Комплектация СОБ и СБ <span class="sub">секция ${esc(B.sec || '—')}; в КЖ2 её нет, берётся из файла блока</span></h2>`;
    if (!sob.length) h += `<div class="empty">В секции нет СОБ и СБ.</div>`;
    else {
      h += `<table class="grid"><thead><tr><th class="num">Этаж</th><th class="num">Поз.</th><th>Наименование блока</th><th>Тип</th><th>Комплектация</th><th>Детали</th><th>Источник</th></tr></thead><tbody>`;
      for (const b of sob) {
        const k = kitOf(b.k.core);
        h += `<tr><td class="num">${esc(b.fl)}</td><td class="num">${esc(b.pos)}</td><td class="mono">${esc(b.name)}</td><td>${tnc(b.k.core)}</td>
          <td class="mono wrap">${k ? esc(kitStr(P.expectedKit(k, false))) : '<span class="muted">—</span>'}</td><td class="mono wrap muted">${k ? esc(kitStr(k.items.filter(x => x.kind === 'd'))) : ''}</td>
          <td>${k ? '<span class="bk-b bk-info">из файла блока</span>' : '<span class="bk-b bk-warn">нет файла блока</span>'}</td></tr>`;
      }
      h += '</tbody></table>';
    }
    body.innerHTML = h;
  }
  const natural = (a, b) => String(a).localeCompare(String(b), 'ru', {numeric: true});

  el('bkBody').addEventListener('change', e => { if (e.target.id === 'bkSec') { B.sec = e.target.value; render(); } });
  el('bkBody').addEventListener('click', async e => {
    const f = e.target.closest('[data-f]'); if (f) { B.filter = f.dataset.f; render(); return; }
    const d = e.target.closest('[data-kdel]');
    if (d) {
      if (!await askUser(`Удалить комплектацию марки ${d.dataset.kdel}? Файл блока можно будет загрузить снова.`)) return;
      try { await gas('deleteBlockKit', B.key, d.dataset.kdel); B.kits = B.kits.filter(k => k.core !== d.dataset.kdel); render(); }
      catch (err) { tellUser('Не удалось удалить: ' + errText(err)); }
      return;
    }
    const t = e.target.closest('[data-take]');
    if (t) return take(dirBlocks().filter(b => String(b.id) === t.dataset.take));
    if (e.target.closest('#bkAllMarks')) { B.allMarks = !B.allMarks; render(); return; }
    if (e.target.closest('#bkTakeAll')) return take(dirBlocks().filter(b => b.sec === B.sec).filter(b => check(b).st === 'diff'));
  });
  /* «Взять из блока»: ПНС/ВСП/НПК из файла блока — ручная правка справочника */
  async function take(list) {
    const ed = list.map(b => {
      const exp = check(b).exp || [], o = {id: b.id};
      [['pns', 'pns'], ['vsp', 'vsp'], ['npk', 'npk']].forEach(([f]) => {
        const v = famList(exp, f).join(', ');
        if (v !== b[f] && (v || b[f]) && !(f === 'npk' && !v)) o[f] = v;
      });
      return o;
    }).filter(o => Object.keys(o).length > 1);
    if (!ed.length) return;
    if (!await askUser(`Записать ПНС/ВСП из файла блока в справочник: строк — ${ed.length}?\nЭто ручная правка: она попадёт в журнал правок и сохранится при повторной загрузке КЖ2.`)) return;
    busy(true, 'Сохраняю правки…', .5);
    try { await gas('editRows', {blocks: ed, items: []}); busy(false); }
    catch (err) { busy(false); await tellUser('Не удалось сохранить: ' + errText(err)); return; }
    APP.loaded = false;
    await openBlk(B.key, B.sec, true);
  }

  /* ---------------- загрузка файлов блоков ---------------- */
  async function uploadFiles(files) {
    files = files.filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    if (!files.length) return;
    busy(true, 'Загрузка модуля чтения PDF…', 0);
    try { await loadPdfjs(); } catch (e) { busy(false); await tellUser('Не удалось запустить модуль чтения PDF: ' + e.message); return; }
    const res = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      busy(true, `Читаю ${f.name}…`, i / files.length);
      const r = {file: f.name, kits: [], warn: []};
      try {
        const doc = await pdfjs.getDocument({data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false, useSystemFonts: true}).promise;
        for (let pn = 1; pn <= doc.numPages; pn++) {
          const {items} = await extractItems(await doc.getPage(pn));
          const k = P.parseKitPage(items);
          if (!k) continue;
          let marks = k.blocks;
          const coreOf = m => (P.blockKey(m) || {}).core;
          const byName = (f.name.replace(/\.pdf$/i, '').match(/(?<![A-Z])(?:(?:BKU|BU|BT|BK|BC|PMK|OBC)\d{2}[\w.-]*|TK-[\w.-]+)/gi) || []).map(m => markLat(m).toUpperCase()).filter(coreOf);
          if (!marks.some(coreOf)) {
            // марка в строке «Блок» не прочиталась целиком (в 87A в тексте только «BU») — берём из имени файла
            marks = byName;
            if (marks.length) r.warn.push(`лист ${pn}: марка блока взята из имени файла (${marks.join(', ')}) — на листе она не читается`);
          } else if (byName.length && !marks.some(m => byName.some(n => coreOf(n) === coreOf(m)))) {
            // в спецификации подписан другой блок (в 3.20L строки «Блок BU69-3.20R») — верим имени файла и предупреждаем
            r.warn.push(`лист ${pn}: ⚠ в спецификации подписан блок ${[...new Set(marks.filter(coreOf))].join(', ')}, а файл назван ${byName.join(', ')}. Комплектация записана по имени файла — проверьте чертёж`);
            marks = byName;
          }
          const cores = [...new Set(marks.map(m => (P.blockKey(m) || {}).core).filter(Boolean))];
          if (!cores.length) { r.warn.push(`лист ${pn}: не удалось определить марку блока`); continue; }
          if (cores.length > 1) r.warn.push(`лист ${pn}: на листе несколько марок (${cores.join(', ')}) — комплектация записана каждой`);
          for (const c of cores) r.kits.push({core: c, sob: P.blockKey(marks.find(m => (P.blockKey(m) || {}).core === c)).sob, marks, items: k.items, page: pn});
          k.warn.forEach(w => r.warn.push(`лист ${pn}: ${w}`));
        }
        if (!r.kits.length) r.warn.push('нет листа «Комплектация блока» со «Спецификацией комплектации блока»');
      } catch (e) { r.warn.push('не удалось прочитать: ' + e.message); }
      res.push(r);
    }
    busy(false);
    // одна марка из нескольких файлов (формы -1, -2): если комплектация одинаковая — одна запись
    const byCore = new Map(), notes = [];
    const sig = it => JSON.stringify(it.map(x => [x.m, x.qty, x.kind, !!x.u]));
    for (const r of res) for (const k of r.kits) {
      const have = byCore.get(k.core);
      if (!have) { byCore.set(k.core, {...k, files: [r.file]}); continue; }
      have.marks = [...new Set(have.marks.concat(k.marks))];
      if (!have.files.includes(r.file)) have.files.push(r.file);
      if (sig(have.items) !== sig(k.items)) notes.push(`${k.core}: в «${r.file}» комплектация другая, чем в «${have.files[0]}». Записана из первого файла — проверьте.`);
    }
    const kits = [...byCore.values()];
    if (!kits.length) { await tellUser('Ни в одном файле не найден лист «Комплектация блока».\n\n' + res.map(r => `${r.file}: ${r.warn.join('; ')}`).join('\n')); return; }
    if (await uploadDialog(res, kits, notes)) {
      busy(true, 'Сохраняю комплектацию…', .6);
      try {
        const who = (() => { try { return localStorage.getItem('kzh2.who') || ''; } catch (e) { return ''; } })();
        const r = await gas('saveBlockKits', {key: B.key, who, kits: kits.map(k => ({core: k.core, sob: k.sob, marks: k.marks, items: k.items, files: k.files}))});
        busy(false);
        await tellUser(`Сохранено: новых марок — ${r.added}, изменено — ${r.updated}, без изменений — ${r.same}.`);
      } catch (e) { busy(false); await tellUser('Не удалось сохранить: ' + errText(e)); return; }
      await openBlk(B.key, B.sec);
    }
  }
  function uploadDialog(res, kits, notes) {
    return new Promise(done => {
      const known = new Set(dirBlocks().filter(b => b.k).map(b => b.k.core));
      const sig = it => JSON.stringify(it.map(x => [x.m, x.qty, x.kind, !!x.u]));
      dlg.querySelector('.hd').innerHTML = `<h3>Файлы блоков: что распознано</h3><div class="small muted">${esc(APP.data.project.name)} · шифр ${esc(B.key)} · файлов: ${res.length}</div>`;
      let h = `<table class="grid"><thead><tr><th>Файл</th><th>Марки на листе</th><th>Итог</th></tr></thead><tbody>`;
      for (const r of res) {
        const ks = r.kits;
        h += `<tr><td class="wrap small">${esc(r.file)}</td><td class="mono wrap">${esc([...new Set(ks.flatMap(k => k.marks))].join(', ') || '—')}</td><td class="wrap">${ks.length ? [...new Set(ks.map(k => k.core))].map(c => {
          const old = kitOf(c), cur = kits.find(k => k.core === c);
          const st = !old ? '<span class="bk-b bk-ok">новая марка</span>' : sig(old.items) === sig(cur.items) ? '<span class="bk-b bk-mute">та же комплектация</span>' : '<span class="bk-b bk-warn">комплектация изменится</span>';
          return `<span class="mono">${esc(c)}</span> ${st}${known.has(c) ? '' : ' <span class="bk-b bk-mute">нет в КЖ2 проекта</span>'}`;
        }).join('<br>') : '<span class="bk-b bk-bad">не распознано</span>'}${r.warn.length ? `<div class="bk-why">${r.warn.map(esc).join('<br>')}</div>` : ''}</td></tr>`;
      }
      h += '</tbody></table>';
      for (const k of kits) {
        const old = kitOf(k.core);
        h += `<h4>${esc(k.core)}${k.sob ? ` <span class="bk-b bk-info">${tnc(k.core)}</span>` : ''}: спецификация комплектации блока</h4>
          <table class="grid"><thead><tr><th>Поз.</th><th>Наименование</th><th>Марка</th><th class="num">Кол.</th><th>Куда идёт</th></tr></thead><tbody>`;
        for (const x of k.items) {
          const f = P.famOf(x.m), ft = {pns: 'ПНС', vsp: 'ВСП', npk: 'НПК', other: k.sob ? 'комплектация ' + tnc(k.core) : 'прочее'}[f];
          const rep = x.u ? (k.items.find(y => !y.u && y.kind === 'a' && P.famOf(y.m) === f && f !== 'other') || {}).m : '';
          h += `<tr class="${x.u ? 'u' : ''}"><td>${x.u ? '«U»' : x.kind === 'd' ? '—' : ''}</td><td class="wrap">${esc(x.name)}</td><td class="mono">${esc(x.m)}</td><td class="num">${x.qty}</td>
            <td class="wrap">${x.kind === 'd' ? '<span class="muted">деталь, для сведения</span>' : esc(ft) + (x.u ? (rep ? ` · вместо ${esc(rep)} при (U)` : ' · при (U)') : '')}</td></tr>`;
        }
        if (!k.items.length) h += `<tr><td colspan="5" class="muted">Позиции не распознаны.</td></tr>`;
        h += '</tbody></table>';
        if (old && sig(old.items) !== sig(k.items)) h += `<div class="small muted">Было: ${esc(kitStr(old.items.filter(x => x.kind === 'a')) || 'только детали, без сборочных единиц')}</div>`;
      }
      if (notes.length) h += `<div class="wn">${notes.map(esc).join('<br>')}</div>`;
      dlg.querySelector('.bd').innerHTML = h;
      dlg.querySelector('.ft').innerHTML = `<button class="btn" data-a="0">Отмена</button><button class="btn primary" data-a="1">Сохранить комплектацию (${kits.length})</button>`;
      const close = v => { dlg.classList.remove('on'); dlg.onclick = null; document.removeEventListener('keydown', key, true); done(v); };
      const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(false); } };
      dlg.onclick = e => { const b = e.target.closest('[data-a]'); if (b) close(b.dataset.a === '1'); };
      document.addEventListener('keydown', key, true);
      dlg.classList.add('on');
    });
  }
})();
