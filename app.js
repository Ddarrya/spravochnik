'use strict';

/* ================= Диалоги (вместо confirm/alert — работают и в артефакте) ================= */
function kzhDialog(msg, withCancel) {
  return new Promise(res => {
    const d = document.getElementById('kzhDlg');
    d.querySelector('.msg').textContent = msg;
    const cancel = d.querySelector('[data-v="0"]'), ok = d.querySelector('[data-v="1"]');
    cancel.style.display = withCancel ? '' : 'none';
    const done = v => { d.classList.remove('on'); cancel.onclick = ok.onclick = null; document.removeEventListener('keydown', key, true); res(v); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); done(false); } else if (e.key === 'Enter') { e.preventDefault(); done(true); } };
    cancel.onclick = () => done(false); ok.onclick = () => done(true);
    document.addEventListener('keydown', key, true);
    d.classList.add('on'); ok.focus();
  });
}
const askUser = msg => kzhDialog(msg, true);
const tellUser = msg => kzhDialog(msg, false);
/* ================= Утилиты ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const MM = 72 / 25.4;
const fmtN = (v, d = 3) => (v === null || v === undefined || v === '' || isNaN(v)) ? '' :
  (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('ru-RU', {maximumFractionDigits: d});
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ================= pdf.js (загружается из интернета) ================= */
let pdfjs = null;
const PDFJS_VER = '6.2.108';
const PDFJS_CDN = [`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/legacy/build/`, `https://unpkg.com/pdfjs-dist@${PDFJS_VER}/legacy/build/`];
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  let last = null;
  for (const base of PDFJS_CDN) {
    try {
      const get = async f => {
        const r = await fetch(base + f);
        if (!r.ok) throw new Error(f + ': HTTP ' + r.status);
        return URL.createObjectURL(new Blob([await r.text()], {type: 'text/javascript'}));
      };
      const [libUrl, wUrl] = await Promise.all([get('pdf.min.mjs'), get('pdf.worker.min.mjs')]);
      const lib = await import(libUrl);
      lib.GlobalWorkerOptions.workerSrc = wUrl;
      // отдельный поток для разбора PDF, если браузер разрешает воркер из blob
      const ok = await new Promise(res => {
        let w;
        try { w = new Worker(wUrl, {type: 'module'}); } catch (e) { res(false); return; }
        const t = setTimeout(() => { w.terminate(); res(false); }, 4000);
        w.onmessage = () => { clearTimeout(t); w.terminate(); res(true); };
        w.onerror = () => { clearTimeout(t); w.terminate(); res(false); };
      });
      if (ok) lib.GlobalWorkerOptions.workerPort = new Worker(wUrl, {type: 'module'});
      pdfjs = lib;
      return pdfjs;
    } catch (e) { last = e; console.warn('pdf.js', base, e); }
  }
  throw new Error('модуль чтения PDF не загрузился из интернета (' + (last && last.message) + ')');
}

/* ================= Справочники ================= */
const GROUPS = [
  {id: 'blocks',   name: 'Объёмные блоки',      check: true,  re: /объ[её]мн\S*\s+(блок|модул|элемент)|блок\S*\s+объ[её]мн|блок[- ]?комнат|модул/i, pre: ['ОБ', 'БО', 'БК', 'ОБМ', 'БОК', 'ОЭ', 'BU', 'BC', 'BT', 'BK', 'PMK', 'OBC', 'TK']},
  {id: 'slabs',    name: 'Плиты перекрытия',    check: true,  re: /плит/i, pre: ['П', 'ПК', 'ПБ', 'ПТ', 'ПЛ', 'ПМ', 'ПР']},
  {id: 'corridor', name: 'Коридорные панели',   check: true,  re: /коридор|перегородк\S*\s+моп|(^|\s)моп(\s|$)/i, pre: ['КП', 'ПКР', 'ПКор']},
  {id: 'parapet',  name: 'Парапетные панели',   check: true,  re: /парапет/i, pre: ['ПП', 'ППН', 'ПрП']},
  {id: 'vent',     name: 'Вентблоки',           check: true,  re: /вент\S*\s*блок|вентиляц/i, pre: ['ВБ', 'ВК', 'ВШ']},
  {id: 'metal',    name: 'Металлоизделия',      check: false, re: /накладн|закладн|детал|уголок|уголк|швеллер|пластин|металл|стальн|полос|двутавр|∟|(^|\s)L\s?\d/i, pre: ['DN', 'ДН', 'МН', 'ЗД', 'У', 'УГ', 'ЗН']},
  {id: 'facade',   name: 'Фасадные панели',     check: true,  re: /фасад|наружн\S*\s+стен|навесн|облицов/i, pre: ['ФП', 'НП', 'НС', 'ПН', 'НСП']},
  {id: 'other',    name: 'Прочее',              check: false, re: null, pre: []},
];
// Порядок проверки по наименованию: сначала узкие признаки
const CLASS_ORDER = ['parapet', 'corridor', 'facade', 'vent', 'metal', 'blocks', 'slabs'];
const G = Object.fromEntries(GROUPS.map(g => [g.id, g]));
const DEFAULT_STOP = 'ГОСТ, ТУ, СП, СНИП, КЖ, КЖИ, КМ, КМД, АР, АС, КР, ОВ, В, А, F, W, М, С, СТ, L, Т, ИЗМ, ЛИСТ, D, Ø, LC, S, К, Н';
const TYPE_NAMES = {
  qty: 'Количество не совпадает', nospec: 'Есть на плане, нет в спецификации', noplan: 'Есть в спецификации, нет на планах',
  attr: 'Разные данные в спецификациях', spell: 'Разное написание марки', parse: 'Не распознано количество'
};

/* ================= Состояние ================= */
const S = {
  files: [], pages: [], rows: [], decisions: {}, disc: [], album: '',
  settings: {project: '', cipher1: '', cipher2: '', section: '', roofFloor: '', mode: 'album', order: 'snake', src: {block: 'auto', pns: 'auto', vsp: 'auto', mop: 'auto', pk: 'auto', pp: 'auto', vbk: 'auto', dn: 'auto'}, extra: '', stop: DEFAULT_STOP, check: Object.fromEntries(GROUPS.map(g => [g.id, g.check]))},
  groupOv: {}, // key -> group id (из «Сводной»)
  nextRowId: 1,
};
window.__kzh = S;
const FIELDS = ['project', 'cipher1', 'cipher2', 'section', 'roofFloor'];
try { const f = JSON.parse(localStorage.getItem('kzh2.fields') || '{}'); FIELDS.forEach(k => { if (typeof f[k] === 'string') S.settings[k] = f[k]; }); } catch (e) { /* хранилище недоступно */ }
function saveFields() { try { localStorage.setItem('kzh2.fields', JSON.stringify(Object.fromEntries(FIELDS.map(k => [k, S.settings[k]])))); } catch (e) { /* ничего */ } }

/* ================= Марки ================= */
const LAT2CYR = {A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х', Y: 'У'};
const CYR2LAT = Object.fromEntries(Object.entries(LAT2CYR).map(([l, c]) => [c, l]));
const LOOK = {...CYR2LAT, 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'к': 'k'};
const latinize = t => String(t).replace(/[АВСЕНКМОРТХУаеорсхук]/g, c => LOOK[c]);
/* Всё на латинице: похожие русские буквы → латинские, остальные русские → транслитерация */
const TRANSLIT = {А:'A',Б:'B',В:'B',Г:'G',Д:'D',Е:'E',Ё:'E',Ж:'ZH',З:'Z',И:'I',Й:'Y',К:'K',Л:'L',М:'M',Н:'H',О:'O',П:'P',Р:'P',С:'C',Т:'T',У:'Y',Ф:'F',Х:'X',Ц:'TS',Ч:'CH',Ш:'SH',Щ:'SCH',Ъ:'',Ы:'Y',Ь:'',Э:'E',Ю:'YU',Я:'YA'};
const SIMILAR = new Set('АВЕКМНОРСТХУ');
function toLatin(t) {
  return String(t == null ? '' : t).replace(/[А-ЯЁа-яё]/g, c => {
    const up = c.toUpperCase(), lo = c !== up;
    if (lo && LOOK[c]) return LOOK[c];
    const v = TRANSLIT[up] ?? '';
    return lo && !SIMILAR.has(up) ? v.toLowerCase() : v;
  });
}
const hasCyr = t => /[А-ЯЁа-яё]/.test(String(t || ''));
function normMark(raw) {
  if (!raw) return '';
  let s = latinize(String(raw).toUpperCase().replace(/[–—−‐‑]/g, '-').replace(/\s+/g, '').replace(/,/g, '.'));
  s = s.replace(/(^|[-.])O(?=[-.\d]|$)/g, '$10'); // буква O вместо нуля (BU69.29-O.L.K)
  s = s.replace(/^([А-ЯЁA-Z]+)-(?=\d)/, '$1');
  return s;
}
/* Марка для показа: если в ней только латинские буквы и похожие на них русские — пишем латиницей (1ВU58 → 1BU58, PVТ-10.5А → PVT-10.5A) */
function canonMark(raw) {
  const letters = String(raw).match(/[A-Za-zА-Яа-яЁё]/g) || [];
  if (letters.length && letters.every(c => /[A-Za-z]/.test(c) || c in LOOK) && (letters.some(c => /[A-Za-z]/.test(c)) || famOf(normMark(raw)))) return latinize(raw);
  return raw;
}
/* Семейства марок: объёмный блок (BU/BC/BT/BK/PMK), ПНС (PNU/PNC), ВСП (PVT-01A…21B), перегородка МОП (прочие PVT), накладные детали DN */
const FAM_NAMES = {block: 'Объёмный блок', pns: 'ПНС — наружная панель блока', vsp: 'ВСП — внутренняя панель блока', npk: 'НПК — панель подземного блока (PNF)', mop: 'Перегородка МОП', dn: 'Накладная деталь'};
const FAM_GROUP = {block: 'blocks', pns: 'blocks', vsp: 'blocks', npk: 'blocks', mop: 'corridor', dn: 'metal', pk: 'slabs', pp: 'parapet', vbk: 'vent'};
Object.assign(FAM_NAMES, {pk: 'Плита перекрытия', pp: 'Парапетная панель', vbk: 'Кровельный вентблок'});
function famOf(key) {
  if (!key) return null;
  if (/(OBC|B[UCTK]|PMK)\d{2}/.test(key) && /^(\d|OBC\d|B[UCTK]\d|PMK\d)/.test(key)) return 'block';
  if (/^TK-?[A-Z]{1,3}-?\d/.test(key)) return 'block'; // технические блоки подземной части: TK-LK-61, TK-LS-61.1
  if (/^PNF\d/.test(key)) return 'npk';
  if (/^PN[UC]\d/.test(key)) return 'pns';
  if (/^PVT(01|02|21)[AB]$/.test(key)) return 'vsp';
  if (/^PVT\d/.test(key)) return 'mop';
  if (/^DN\d/.test(key)) return 'dn';
  if (/^PK\d/.test(key)) return 'pk';
  if (/^PP\d/.test(key)) return 'pp';
  if (/^VBK\d/.test(key)) return 'vbk';
  return null;
}
const prefixOf = key => famOf(key) === 'block' ? (/^TK/.test(key) ? 'TK' : key.match(/(OBC|B[UCTK]|PMK)(?=\d)/)[0]) : (key.match(/^[А-ЯЁA-Z]+/) || [''])[0];
const classOf = key => famOf(key) || prefixOf(key);
function stopSet() {
  return new Set(S.settings.stop.split(/[,;\s]+/).map(x => x.trim().toUpperCase()).filter(Boolean).map(x => normMark(x)));
}
const MARK_RE = /(^|[^0-9A-Za-zА-Яа-яЁё])([A-ZА-ЯЁ]{1,4}[а-яё]?\s?[-–—]?\s?\d{1,4}(?:[.,\-–]\d{1,4}){0,3}(?:-?[A-Za-zА-ЯЁа-яё](?![А-ЯЁа-яёA-Za-z]))?)(?![0-9A-Za-zА-Яа-яЁё])/g;
const FAM_RE = /(?<![A-Za-z0-9])((?:\d{2,6}-)?\d{0,2}(?:OBC|B[UCTK]|PMK)\d{2}(?:[A-Za-z0-9.\-]*[A-Za-z0-9])?|TK-[A-Z]{1,3}-\d+(?:\.\d+)?[A-Za-z]?|PNF-?\d+[A-Za-z]?|PN[UC]-?\d(?:[0-9A-Za-z.]*[0-9A-Za-z])?|PVT-?\d(?:[0-9A-Za-z.]*[0-9A-Za-z])?|DN-?\d+[A-Za-z]?|P[kK]-?\d(?:[0-9A-Za-z.\-]*[0-9A-Za-z])?|VBK-?\d+[A-Za-z]?|PP-?\d{1,3}(?:-\d{1,3})?[A-Za-z]?)(?![A-Za-z0-9])/g;
function findMarks(text, stop) {
  const out = [];
  if (!text) return out;
  const spans = [];
  let m;
  FAM_RE.lastIndex = 0;
  const lt = latinize(text); // ищем коды по тексту, где русские «похожие» буквы заменены латинскими
  while ((m = FAM_RE.exec(lt))) {
    const raw = canonMark(text.substr(m.index, m[1].length)), key = normMark(raw);
    // приписка в скобках сразу после марки — «1003-1BK58-3.01LO-1(U)»: входит в наименование, но не в ключ сверки
    const sx = text.substr(m.index + m[1].length).match(/^\s?\(\s*([A-Za-zА-Яа-яЁё]{1,3})\s*\)/);
    out.push({raw, key, pre: prefixOf(key), fam: famOf(key), cls: classOf(key), index: m.index, sfx: sx ? '(' + toLatin(sx[1]).toUpperCase() + ')' : ''});
    spans.push([m.index, m.index + raw.length]);
  }
  MARK_RE.lastIndex = 0;
  while ((m = MARK_RE.exec(text))) {
    const raw = m[2].trim(), idx = m.index + m[1].length;
    if (spans.some(([a, b]) => idx < b && idx + raw.length > a)) continue;
    const key = normMark(raw);
    const pre = prefixOf(key);
    if (!pre || stop.has(pre)) continue;
    out.push({raw: canonMark(raw), key, pre, fam: famOf(key), cls: classOf(key), index: idx});
  }
  return out.sort((a, b) => a.index - b.index);
}
function parseNum(s, last = false) {
  if (s === null || s === undefined) return null;
  const t = String(s).replace(/(\d)[\s  ]+(?=\d{3}(\D|$))/g, '$1');
  const all = t.match(/-?\d+(?:[.,]\d+)?/g);
  if (!all) return null;
  const v = parseFloat((last ? all[all.length - 1] : all[0]).replace(',', '.'));
  return isNaN(v) ? null : v;
}

/* ================= Классификация ================= */
function classifyText(t) {
  if (!t) return null;
  t = cyrize(t);
  for (const id of CLASS_ORDER) if (G[id].re && G[id].re.test(t)) return id;
  return null;
}
function classifyPrefix(pre) {
  for (const g of GROUPS) if (g.pre.some(p => normMark(p) === pre)) return g.id;
  return null;
}
function autoGroup(r) {
  const f = r.key && famOf(r.key);
  if (f) return FAM_GROUP[f];
  if (/керамзит|бетон|раствор|арматур|∅|ø|А500|А240|A500|A240/i.test(r.name || '')) return 'other';
  return classifyText(r.name) || classifyText(r.section) || classifyText(r.specTitle) || (r.key && classifyPrefix(prefixOf(r.key))) || 'other';
}
function rowGroup(r) {
  if (r.groupOv) return r.groupOv;
  if (r.key && S.groupOv[r.key]) return S.groupOv[r.key];
  return r.groupAuto || 'other';
}

/* ================= Извлечение текста ================= */
async function extractItems(page) {
  const vp = page.getViewport({scale: 1});
  const tc = await page.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const t = pdfjs.Util.transform(vp.transform, it.transform);
    let fs = Math.hypot(t[2], t[3]);
    let dx = t[0], dy = t[1];
    const dl = Math.hypot(dx, dy) || 1;
    if (!fs) fs = dl;
    dx /= dl; dy /= dl;
    const ux = dy, uy = -dx; // «вверх» в системе с осью y вниз
    let w = it.width;
    if (!w || w < 0.1) w = fs * 0.55 * it.str.length;
    const ox = t[4], oy = t[5];
    const pts = [[ox - ux * fs * .25, oy - uy * fs * .25], [ox + dx * w - ux * fs * .25, oy + dy * w - uy * fs * .25],
      [ox + ux * fs, oy + uy * fs], [ox + dx * w + ux * fs, oy + dy * w + uy * fs]];
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const ang = Math.atan2(dy, dx) * 180 / Math.PI;
    const o = ((Math.round(ang / 90) % 4) + 4) % 4;
    items.push({str: it.str, font: it.fontName, ox, oy, dx, dy, w, fs, o,
      x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys)});
  }
  // одна и та же надпись, наложенная дважды в одном месте (копия в чертеже) — считаем один раз (v3.1.3)
  const seen = new Set();
  const uniq = items.filter(it => { const k = it.str.trim() + '|' + Math.round(it.ox * 2) + '|' + Math.round(it.oy * 2) + '|' + it.o; if (seen.has(k)) return false; seen.add(k); return true; });
  return {items: uniq, W: vp.width, H: vp.height};
}
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
function buildSegments(items) {
  const segs = [];
  for (let o = 0; o < 4; o++) {
    const d = DIRS[o];
    const arr = items.filter(i => i.o === o).map(i => ({i, u: i.ox * d[0] + i.oy * d[1], v: -i.ox * d[1] + i.oy * d[0]}));
    arr.sort((a, b) => a.v - b.v || a.u - b.u);
    const lines = [];
    for (const a of arr) {
      const ln = lines.length ? lines[lines.length - 1] : null;
      if (ln && Math.abs(a.v - ln.v) < 0.45 * Math.max(a.i.fs, ln.fs)) ln.list.push(a);
      else lines.push({v: a.v, fs: a.i.fs, list: [a]});
    }
    for (const ln of lines) {
      ln.list.sort((a, b) => a.u - b.u);
      let cur = null;
      for (const a of ln.list) {
        const fs = a.i.fs;
        if (cur && a.u - cur.end < 1.0 * fs) {
          const gap = a.u - cur.end;
          // отдельный пробел, если следующая надпись — начало марки («250» + «Pk-1003-3A-E») или размер после марки («…A-E» + «250»)
          const nx = latinize(a.i.str).trimStart();
          const markStart = /^(P[kK]-?\d|PN[UCF]-?\d|PVT-?\d|PP-?\d|VBK-?\d|DN-?\d|TK-[A-Z]|\d{2,6}-\d{0,2}(OBC|B[UCTK]|PMK)\d|\d{0,2}(OBC|B[UCTK]|PMK)\d{2})/.test(nx);
          const numAfterMark = /^\d+$/.test(nx) && /[A-Za-zА-Яа-яЁё)]$/.test(cur.str);
          // последняя буква марки отдельной надписью вплотную («1702-5ВС69.34-0.0-11» + «А», «ВК29.22-L.S-01» + «А») — без пробела (v3.1.3)
          const tailLetter = /^[A-Za-zА-ЯЁ]$/.test(a.i.str.trim()) && /\d$/.test(cur.str.trimEnd()) && gap < 0.35 * fs;
          if (tailLetter) cur.str = cur.str.trimEnd() + a.i.str.trim();
          else cur.str += ((gap > 0.12 * fs || markStart || numAfterMark) && !/\s$/.test(cur.str) && !/^\s/.test(a.i.str) ? ' ' : '') + a.i.str;
          cur.items.push(a.i); cur.end = Math.max(cur.end, a.u + a.i.w);
        } else {
          cur = {str: a.i.str, items: [a.i], end: a.u + a.i.w, o, fs};
          segs.push(cur);
        }
      }
    }
  }
  for (const s of segs) {
    s.x0 = Math.min(...s.items.map(i => i.x0)); s.x1 = Math.max(...s.items.map(i => i.x1));
    s.y0 = Math.min(...s.items.map(i => i.y0)); s.y1 = Math.max(...s.items.map(i => i.y1));
    s.fs = Math.max(...s.items.map(i => i.fs));
    s.str = s.str.replace(/\s+/g, ' ').trim();
    // «ВК29.22-L.S-01 А», «1702-5ВС69.34-0.0-11 А»: последняя буква марки отделена пробелом — приклеиваем (v3.1.3)
    s.str = s.str.replace(/(-[0-9A-Za-zА-Яа-яЁё.]*\d) ([A-ZА-ЯЁ])(?=$|[\s(])/g, '$1$2');
  }
  return segs;
}

/* ================= Растровый анализ таблицы ================= */
async function renderInk(page, W, H) {
  const R = Math.min(2.5, Math.sqrt(16e6 / (W * H)));
  const vp = page.getViewport({scale: R});
  const cv = document.createElement('canvas');
  cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
  const ctx = cv.getContext('2d', {willReadFrequently: true});
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  await page.render({canvasContext: ctx, canvas: cv, viewport: vp, background: '#ffffff', annotationMode: 0}).promise;
  const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
  const ink = new Uint8Array(cv.width * cv.height);
  for (let p = 0, q = 0; q < ink.length; p += 4, q++) ink[q] = Math.min(d[p], d[p + 1], d[p + 2]) < 190 ? 1 : 0;
  cv.width = cv.height = 1;
  return {ink, w: Math.floor(vp.width), h: Math.floor(vp.height), R};
}
function vrun(img, x, y) {
  const {ink, w, h} = img;
  const on = yy => ink[yy * w + x] || ink[yy * w + x - 1] || ink[yy * w + x + 1];
  if (x < 1 || x >= w - 1 || y < 0 || y >= h || !on(y)) return null;
  let top = y, bot = y, gap = 0;
  for (let yy = y - 1; yy >= 0; yy--) { if (on(yy)) { top = yy; gap = 0; } else if (++gap > 2) break; }
  gap = 0;
  for (let yy = y + 1; yy < h; yy++) { if (on(yy)) { bot = yy; gap = 0; } else if (++gap > 2) break; }
  return {top, bot, len: bot - top};
}
function vlinesAt(img, y, xa, xb, minLen) {
  const out = [];
  let cur = null;
  for (let x = Math.max(1, Math.floor(xa)); x < Math.min(img.w - 1, Math.ceil(xb)); x++) {
    const r = vrun(img, x, y);
    if (r && r.len >= minLen) {
      if (cur && x - cur.xe <= 2) { cur.xe = x; if (r.len > cur.len) Object.assign(cur, {top: r.top, bot: r.bot, len: r.len}); }
      else { cur = {xs: x, xe: x, top: r.top, bot: r.bot, len: r.len}; out.push(cur); }
    }
  }
  out.forEach(l => l.x = (l.xs + l.xe) / 2);
  return out;
}
function hlines(img, xa, xb, ya, yb) {
  const {ink, w} = img;
  const out = [];
  const x0 = Math.max(0, Math.floor(xa + 3)), x1 = Math.min(w - 1, Math.ceil(xb - 3));
  const need = (x1 - x0) * 0.85;
  let cur = null;
  for (let y = Math.max(1, Math.floor(ya)); y < Math.min(img.h - 1, Math.ceil(yb)); y++) {
    let n = 0;
    for (let x = x0; x < x1; x++) if (ink[y * w + x] || ink[(y - 1) * w + x] || ink[(y + 1) * w + x]) n++;
    if (n >= need) {
      if (cur && y - cur.ye <= 2) cur.ye = y; else { cur = {ys: y, ye: y}; out.push(cur); }
    }
  }
  out.forEach(l => l.y = (l.ys + l.ye) / 2);
  return out;
}
const HEADER_WORD = /^(поз|позиция|обозначение|наименование|наим|кол|кол-во|количество|масса|ед|кг|т|примечание|примеч|прим|марка|шт|всего|на|этаж|этажи|элемента|изделия|изделий|ед\.изм|\d{1,2}|[-–])$/i;
/* Русский текст, где часть букв набрана латиницей (Hаименование, Koл-вo) → кириллица */
const L2C = {a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', x: 'х', y: 'у', k: 'к', m: 'м', t: 'т', h: 'н', b: 'в', A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х', Y: 'У'};
const cyrize = t => String(t).replace(/[A-Za-z]+/g, w => /[А-Яа-яЁё]/.test(String(t)) || /^[aeopcxykmthbAEOPCXYKMTHB]+$/.test(w) ? w.replace(/[aeopcxykmthbABCEHKMOPTXY]/g, ch => L2C[ch] || ch) : w);
function isHeaderish(str) {
  const toks = cyrize(str).toLowerCase().split(/[\s,.:/()]+/).filter(Boolean);
  return toks.length > 0 && toks.every(t => HEADER_WORD.test(t));
}
function colRole(label) {
  const l = cyrize(label).toLowerCase().replace(/\s+(?=[а-яё]\b)/g, '');
  if (/наимен/.test(l)) return 'name';
  if (/обознач/.test(l)) return 'desig';
  if (/(^|\s)поз/.test(l)) return 'pos';
  if (/марк/.test(l)) return 'mark';
  if (/всего/.test(l)) return 'qtyTotal';
  if (/кол/.test(l)) return 'qty';
  if (/масс/.test(l)) return 'mass';
  if (/примеч/.test(l)) return 'note';
  return '';
}
function joinCell(items) {
  if (!items.length) return '';
  items.sort((a, b) => a.oy - b.oy || a.ox - b.ox);
  const lines = [];
  for (const it of items) {
    const ln = lines[lines.length - 1];
    if (ln && Math.abs(it.oy - ln.y) < 0.45 * it.fs) ln.list.push(it); else lines.push({y: it.oy, list: [it]});
  }
  let out = '';
  for (const ln of lines) {
    ln.list.sort((a, b) => a.ox - b.ox);
    let s = '', end = null;
    for (const it of ln.list) {
      if (end !== null && it.ox - end > 0.12 * it.fs && !/\s$/.test(s)) s += ' ';
      s += it.str; end = it.ox + it.w;
    }
    s = s.trim();
    if (!out) out = s;
    else if (/[а-яёa-z]-$/i.test(out) && /^[а-яё]/.test(s)) out = out.slice(0, -1) + s;
    else out += ' ' + s;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/* Таблица по найденным линиям сетки */
function tableFromLines(anchor, items, img) {
  const R = img.R, fp = anchor.fs * R;
  const ax0 = anchor.x0 * R, ax1 = anchor.x1 * R, ay = ((anchor.y0 + anchor.y1) / 2) * R;
  const span = 500 * MM * R;
  const cand = vlinesAt(img, Math.round(ay), ax0 - span, ax1 + span, 1.6 * fp);
  const left = cand.filter(c => c.x < ax0 + 1).pop();
  const right = cand.find(c => c.x > ax1 - 1);
  if (!left || !right) return null;
  const tol = Math.max(0.8 * fp, 4);
  if (Math.abs(left.top - right.top) > tol) return null;
  // верх шапки и (минимум) её низ — по линиям графы «Наименование»; внутренние линии могут прерываться строками-разделами
  const refTop = Math.max(left.top, right.top), hb = Math.min(left.bot, right.bot);
  // верхняя граница таблицы между двумя линиями должна быть сплошной (без разрывов), иначе это уже другая таблица или рамка листа
  const gapMax = Math.max(4, 1.5 * MM * R);
  const border = (y, xa, xb) => {
    let gap = 0;
    for (let x = Math.round(Math.min(xa, xb)) + 2; x < Math.max(xa, xb) - 2; x++) {
      let on = false;
      for (let dy = -2; dy <= 2 && !on; dy++) { const yy = Math.round(y) + dy; if (yy >= 0 && yy < img.h && img.ink[yy * img.w + x]) on = true; }
      gap = on ? 0 : gap + 1;
      if (gap > gapMax) return false;
    }
    return true;
  };
  const cover = c => c.top < refTop + tol && c.bot > hb - tol;
  const acc = [left, right];
  let prev = left;
  for (let i = cand.indexOf(left) - 1; i >= 0; i--) {
    const c = cand[i]; if (!cover(c)) continue;
    if (!border(refTop, c.x, prev.x) || !border(hb, c.x, prev.x)) break; // верх и низ шапки должны продолжаться (иначе это рамка листа)
    acc.unshift(c); prev = c;
  }
  prev = right;
  for (let i = cand.indexOf(right) + 1; i < cand.length; i++) {
    const c = cand[i]; if (!cover(c)) continue;
    if (!border(refTop, prev.x, c.x) || !border(hb, prev.x, c.x)) break;
    acc.push(c); prev = c;
  }
  if (acc.length < 3) return null;
  const L = acc[0].x, Rr = acc[acc.length - 1].x;
  const bot = Math.min(acc[0].bot, acc[acc.length - 1].bot); // низ таблицы — по внешним рамкам
  const xs = acc.map(c => c.x);
  const hl = hlines(img, L, Rr, refTop - 3, bot + 4);
  const headBot = hl.find(h => h.y > ay + 0.3 * fp);
  if (!headBot) return null;
  const after = hl.filter(h => h.y > headBot.y + 2);
  const bands = [];
  let p = headBot.y;
  for (const h of after) { if (h.y - p > 0.6 * fp) bands.push([p, h.y]); p = h.y; }
  if (bot - p > 0.6 * fp) bands.push([p, bot]);
  // подграфы (например, «Кол-во: 1 эт. | всего») — линии, перекрывающие строку тела целиком
  const sub = [];
  const probeBands = bands.slice(0, 40);
  for (const [b0, b1] of probeBands) {
    for (const c of vlinesAt(img, Math.round((b0 + b1) / 2), L + 3, Rr - 3, (b1 - b0) * 0.7)) {
      if (c.top <= b0 + 3 && c.bot >= b1 - 3 && c.xe - c.xs <= Math.max(3, 0.6 * MM * R)) {
        const e = sub.find(q => Math.abs(q.x - c.x) <= 3);
        if (e) e.n++; else sub.push({x: c.x, n: 1});
      }
    }
  }
  // настоящая подграфа делит графу шапки: подписи шапки есть и слева, и справа от линии (1 эт. | всего); рамки штампов и QR-коды — нет
  const head = items.filter(it => it.o === 0 && it.font === anchor.font && (it.y0 + it.y1) / 2 * R > refTop && (it.y0 + it.y1) / 2 * R < headBot.y);
  const base = [...xs].sort((a, b) => a - b);
  for (const q of sub) {
    if (!xs.every(x => Math.abs(x - q.x) > 0.5 * fp)) continue;
    const a = base.filter(x => x < q.x).pop(), b = base.find(x => x > q.x);
    if (a === undefined || b === undefined) continue;
    const cx = it => (it.x0 + it.x1) / 2 * R;
    if (head.some(it => cx(it) > a && cx(it) < q.x) && head.some(it => cx(it) > q.x && cx(it) < b)) xs.push(q.x);
  }
  xs.sort((a, b) => a - b);
  return {L: L / R, Rr: Rr / R, top: refTop / R, bot: bot / R, headBot: headBot.y / R,
    xs: xs.map(x => x / R), bands: bands.map(b => [b[0] / R, b[1] / R]), byLines: true, font: anchor.font};
}
/* Запасной вариант: таблица без сетки, по тексту */
function tableFromText(anchor, segs) {
  const fs = anchor.fs;
  const ay = (anchor.y0 + anchor.y1) / 2;
  const head = segs.filter(s => s.o === 0 && Math.abs((s.y0 + s.y1) / 2 - ay) < 2.5 * fs && isHeaderish(s.str));
  head.sort((a, b) => a.x0 - b.x0);
  const cols = [];
  for (const s of head) {
    const c = (s.x0 + s.x1) / 2;
    const ex = cols.find(k => Math.abs(k.c - c) < 2 * fs);
    if (ex) ex.label += ' ' + s.str; else cols.push({c, label: s.str});
  }
  cols.sort((a, b) => a.c - b.c);
  if (cols.length < 3) return null;
  const xs = [cols[0].c - (cols[1].c - cols[0].c) / 2];
  for (let i = 1; i < cols.length; i++) xs.push((cols[i - 1].c + cols[i].c) / 2);
  xs.push(cols[cols.length - 1].c + (cols[cols.length - 1].c - cols[cols.length - 2].c) / 2);
  const headBot = Math.max(...head.map(s => s.y1));
  // строки до большого разрыва
  const body = segs.filter(s => s.o === 0 && s.y0 > headBot - 1 && (s.x0 + s.x1) / 2 > xs[0] && (s.x0 + s.x1) / 2 < xs[xs.length - 1]).sort((a, b) => a.y0 - b.y0);
  let bot = headBot, last = headBot;
  for (const s of body) { if (s.y0 - last > 4 * fs) break; last = Math.max(last, s.y1); bot = last; }
  return {L: xs[0], Rr: xs[xs.length - 1], top: Math.min(...head.map(s => s.y0)) - fs * .5, bot: bot + 1, headBot, xs, bands: null, byLines: false, labels: cols, font: anchor.font};
}

function parseTable(T, items, segs, page, stop) {
  const cols = [];
  for (let i = 0; i < T.xs.length - 1; i++) cols.push({x0: T.xs[i], x1: T.xs[i + 1], label: '', role: '', its: []});
  const inCol = x => cols.findIndex(c => x >= c.x0 && x < c.x1);
  const hz = items.filter(i => i.o === 0);
  // шапка
  for (const it of hz) {
    const cy = (it.y0 + it.y1) / 2, cx = (it.x0 + it.x1) / 2;
    if (cy > T.top - 1 && cy < T.headBot && cx > T.L && cx < T.Rr && (!T.font || it.font === T.font)) {
      const k = inCol(cx); if (k >= 0) cols[k].its.push(it);
    }
  }
  cols.forEach(c => { c.label = joinCell(c.its); delete c.its; }); // склейка по расстоянию — работает и для текста по буквам
  if (T.labels) T.labels.forEach(l => { const k = inCol(l.c); if (k >= 0 && !cols[k].label.includes(l.label)) cols[k].label += ' ' + l.label; });
  cols.forEach(c => { c.label = c.label.replace(/\s+/g, ' ').trim(); c.role = colRole(c.label); });
  const roles = {};
  const qT = cols.findIndex(c => c.role === 'qtyTotal');
  cols.forEach((c, i) => {
    let r = c.role;
    if (r === 'qtyTotal') r = 'qty';
    else if (r === 'qty' && qT >= 0) return;
    if (r === 'mass' && roles.mass !== undefined) { if (/ед/.test(c.label.toLowerCase()) && !/ед/.test(cols[roles.mass].label.toLowerCase())) roles.mass = i; return; }
    if (r && roles[r] === undefined) roles[r] = i;
  });
  const isSpec = roles.qty !== undefined && roles.name !== undefined;
  const qAlt = qT >= 0 ? cols.map((c, i) => i).filter(i => i !== qT && (cols[i].role === 'qty' || (cols[i].role === '' && i === qT - 1))) : [];
  const mLabel = roles.mass !== undefined ? cols[roles.mass].label : '';
  const massK = /(^|[\s,.])т\.?(\s|$)/i.test(mLabel) && !/кг/i.test(mLabel) ? 1000 : 1; // масса в тоннах → кг
  // заголовок таблицы — текст прямо над ней
  const above = segs.filter(s => s.o === 0 && s.y1 <= T.top + 1 && s.y1 > T.top - 4 * s.fs && s.x1 > T.L && s.x0 < T.Rr && !isHeaderish(s.str))
    .sort((a, b) => b.y1 - a.y1);
  const title = above.length ? above[0].str : '';
  const tblFloors = cols.map(c => floorsFromLabel(c.label)).find(f => f.length) || floorsFromLabel(cols.map(c => c.label).join(' ')) || [];
  const tbl = {bbox: [T.L, T.top, T.Rr, T.bot], isSpec, title, floors: tblFloors, cols: cols.map(c => c.label), byLines: T.byLines, rows: 0};
  if (!isSpec) return {tbl, rows: []};
  // тело
  const bodyItems = hz.filter(it => {
    const cy = (it.y0 + it.y1) / 2 + (it.y1 - it.y0) * 0.1, cx = (it.x0 + it.x1) / 2;
    return cy > T.headBot && cy < T.bot && cx > T.L && cx < T.Rr;
  });
  {
    const fonts = {};
    bodyItems.forEach(it => { fonts[it.font] = (fonts[it.font] || 0) + 1; });
    const headFonts = new Set(hz.filter(it => { const cy = (it.y0 + it.y1) / 2, cx = (it.x0 + it.x1) / 2; return cy > T.top && cy < T.headBot && cx > T.L && cx < T.Rr; }).map(it => it.font));
    const alien = f => f !== T.font && fonts[f] < 0.3 * bodyItems.length; // текст наложенного штампа и т.п.
    for (let i = bodyItems.length - 1; i >= 0; i--) if (alien(bodyItems[i].font)) bodyItems.splice(i, 1);
  }
  const probe = it => it.x0 + Math.min((it.x1 - it.x0) / 2, it.fs);
  const cellsOf = list => {
    const cells = cols.map(() => []);
    for (const it of list) { const k = inCol(probe(it)); if (k >= 0) cells[k].push(it); }
    const txt = cells.map(joinCell);
    const get = r => roles[r] !== undefined ? txt[roles[r]] : '';
    let qty = get('qty');
    if (!qty && qAlt.length) qty = qAlt.map(i => txt[i]).filter(Boolean).pop() || ''; // «всего» пустая — берём количество из подграфы (например, «Кровля»)
    return {pos: get('pos'), mark: get('mark'), desig: get('desig'), name: get('name'), qty, mass: get('mass'), note: get('note'), all: txt};
  };
  let groups = [];
  if (T.bands && T.bands.length) {
    for (const [a, b] of T.bands) groups.push(bodyItems.filter(it => { const cy = (it.y0 + it.y1) / 2; return cy >= a && cy < b; }));
  } else {
    // без горизонтальных линий: строки по тексту с продолжением
    const lines = [];
    bodyItems.sort((a, b) => a.oy - b.oy);
    for (const it of bodyItems) { const ln = lines[lines.length - 1]; if (ln && Math.abs(it.oy - ln.y) < 0.45 * it.fs) ln.list.push(it); else lines.push({y: it.oy, fs: it.fs, list: [it]}); }
    let cur = null, lastY = -1e9;
    for (const ln of lines) {
      const c = cellsOf(ln.list);
      const starts = c.pos || c.qty || c.mark;
      if (starts || !cur || ln.y - lastY > 1.7 * ln.fs) { cur = [...ln.list]; groups.push(cur); }
      else cur.push(...ln.list);
      lastY = ln.y;
    }
  }
  const out = [];
  let section = '';
  for (const g of groups) {
    if (!g.length) continue;
    const c = cellsOf(g);
    if (!c.all.some(Boolean)) continue;
    const joined = c.all.filter(Boolean).join(' ');
    if (!c.pos && !c.qty && !c.mass && !findMarks(joined, stop).length) { section = joined; continue; } // строка-раздел («… на отметке …»)
    if (!c.name && !c.pos && !c.qty && !c.mark) continue;
    let mk = null;
    if (c.mark) mk = findMarks(c.mark, stop)[0] || (c.mark.trim() ? {raw: c.mark.trim(), key: normMark(c.mark)} : null);
    if (!mk && c.pos) { const f = findMarks(c.pos, stop)[0]; if (f && normMark(c.pos) === f.key) mk = f; }
    if (!mk) mk = findMarks(c.name, stop)[0] || null;
    if (!mk && c.desig && !/гост|ту\s|серия|снип|сп\s/i.test(c.desig)) { const f = findMarks(c.desig, stop); if (f.length === 1 && normMark(c.desig) === f[0].key) mk = f[0]; }
    if (mk && normMark(c.name) === mk.key) c.name = mk.raw;
    const yTop = Math.min(...g.map(i => i.y0)), yBot = Math.max(...g.map(i => i.y1));
    const r = {
      id: 'r' + (S.nextRowId++), page: page.idx, specTitle: title || page.title || '', section,
      pos: c.pos, mark: mk ? mk.raw : '', key: mk ? mk.key : '', desig: c.desig, name: c.name,
      qtyRaw: c.qty, qty: /^\s*[-–—]+\s*$/.test(c.qty) ? 0 : parseNum(c.qty, true), massRaw: c.mass, mass: parseNum(c.mass) === null ? null : parseNum(c.mass) * massK, note: c.note,
      excluded: false, added: false, edits: [], bbox: [T.L, yTop, T.Rr, yBot], floors: tblFloors,
    };
    r.groupAuto = autoGroup(r);
    out.push(r);
  }
  tbl.rows = out.length;
  return {tbl, rows: out};
}

/* ================= Разбор листа ================= */
function pageTitle(segs, W, H) {
  const inStamp = s => s.x0 > W - 195 * MM && s.y0 > H - 62 * MM;
  const st = segs.filter(s => s.o === 0 && inStamp(s)).map(s => ({...s, str: cyrize(s.str)}));
  const TITLE_RE = /(схем|план|спецификац|ведомост|общие данные|узл|узел|разрез|фрагмент|раскладк|кладочн|сечени|монтаж|фасад|развертк|разв[её]ртк)/i;
  st.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const i = st.findIndex(s => TITLE_RE.test(s.str) && !/^(изм|лист|стадия|формат)/i.test(s.str));
  if (i < 0) { // нет в штампе — берём самый крупный заголовок на поле листа
    const big = segs.filter(s => s.o === 0 && TITLE_RE.test(s.str) && s.str.length < 140 && !/схема\s+блокировк/i.test(s.str)).sort((a, b) => b.fs - a.fs);
    return big.length ? big[0].str : '';
  }
  let t = st[i].str, last = st[i];
  for (const s of st.slice(i + 1)) {
    if (Math.abs(s.x0 - last.x0) < 3 * s.fs && s.y0 - last.y1 < 1.2 * s.fs && s.y0 > last.y0 && !/^(лист|стадия|листов|изм|формат)/i.test(s.str) && !/^\d+$/.test(s.str)) {
      t += (/-$/.test(t) ? '' : ' ') + s.str; last = s;
    }
  }
  return t.replace(/\s+/g, ' ').trim();
}
function floorsFromTitle(t) {
  let m = t.match(/с\s*(\d+)\s*-?\s*(?:го|й|ого)?\s+по\s+(\d+)/i);
  if (m && +m[2] > +m[1] && +m[2] - +m[1] < 100) return Array.from({length: +m[2] - +m[1] + 1}, (_, i) => +m[1] + i);
  m = t.match(/(\d+)\s*[-–÷…]\s*(\d+)\s*(?:-?[а-я]{1,3})?\s*эт/i);
  if (m) { const a = +m[1], b = +m[2]; if (b > a && b - a < 100) return Array.from({length: b - a + 1}, (_, i) => a + i); }
  m = t.match(/(\d+)\s*-?\s*(?:го|й|ой|ий)?\s+этаж/i) || t.match(/(\d+)\s*-?\s*(?:го|й|ой|ий)\s*этаж/i);
  if (m && +m[1] < 200) return [+m[1]];
  return [];
}
function floorsFromLabel(l) {
  let m = String(l).match(/(\d+)\s*[-–]\s*(\d+)\s*эт/i);
  if (m && +m[2] > +m[1] && +m[2] - +m[1] < 100) return Array.from({length: +m[2] - +m[1] + 1}, (_, i) => +m[1] + i);
  m = String(l).match(/(\d+)\s*эт/i);
  if (m) return [+m[1]];
  if (/кровл/i.test(l)) return ['кровля'];
  return [];
}
/* Этажи в виде текста для поля ввода: [5,6,7] → «5-7» */
function floorsText(f) {
  if (!f || !f.length) return '';
  if (f.every(x => typeof x === 'number') && f.length > 1 && f.every((x, i) => i === 0 || x === f[i - 1] + 1)) return `${f[0]}-${f[f.length - 1]}`;
  return f.join(', ');
}
function parseFloors(t) {
  const out = [];
  for (const tok of String(t).split(/[,;]+/).map(x => x.trim()).filter(Boolean)) {
    const m = tok.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (m && +m[2] >= +m[1] && +m[2] - +m[1] < 100) { for (let i = +m[1]; i <= +m[2]; i++) out.push(i); continue; }
    if (/^\d+$/.test(tok)) out.push(+tok); else out.push(/кров/i.test(tok) ? 'кровля' : tok);
  }
  return out;
}
/* Этаж для выгрузки: 01, 02 … 12; кровля — номер из поля «Этаж кровли» */
function fmtFloor(v) {
  if (v === null || v === undefined || v === '') return '';
  if (v === 'кровля') return S.settings.roofFloor || 'кровля';
  if (/^\d+$/.test(String(v))) return String(v).padStart(2, '0');
  return String(v);
}
function defaultRoofFloor() {
  const nums = S.pages.flatMap(P => (P.floors || []).filter(x => typeof x === 'number'));
  return nums.length ? String(Math.max(...nums) + 1).padStart(2, '0') : '';
}
function multFromTitle(t) { const f = floorsFromTitle(t); return f.length > 1 ? f.length : 1; }
function floorLabel(P, k) {
  if (P.levels && P.levels[k] !== undefined && !/^z/.test(String(P.levels[k]))) return P.levels[k];
  const f = P.floors || [];
  if (f.length && f.length === Math.round(P.mult)) return f[k];
  if (P.mult > 1) return `повтор ${k + 1} из ${Math.round(P.mult)}`;
  return f.length === 1 ? f[0] : '';
}
function planType(t) {
  if (/кладочн/i.test(t) || /расположени\S*\s+(объ[её]мн\S*\s+)?(блок|модул)/i.test(t)) return 'kl';
  if (/мо?н?тажн/i.test(t)) return 'mont'; // и с опечаткой «Мотажный план» (v3.1.3)
  return 'scheme';
}
const PTYPES = {kl: 'Кладочный план / схема блоков', mont: 'Монтажный план', scheme: 'Схема расположения', none: 'Не учитывать'};
const PRANK = {kl: 1, mont: 2, scheme: 3};
function elevationsOf(t) {
  // «+8.980, 11.990, 15.000» — после первой отметки со знаком следующие через «, » могут быть без знака
  const m = String(t || '').match(/[+-]\s?\d{1,3}[.,]\d{3}(?:\s*(?:,\s+|;\s*)[+-]?\s?\d{1,3}[.,]\d{3})*/g) || [];
  const list = m.flatMap(x => x.split(/,\s+|;\s*/)).map(x => parseFloat(x.replace(/\s/g, '').replace(',', '.')));
  return {list, range: list.length === 2 && /\d\s*(\.\.\.|…)\s*[+-]/.test(t)};
}
function isPlanTitle(t) {
  return /(схем|план|раскладк|расположени|монтажн|кладочн)/i.test(t) && !/^\s*(спецификац|ведомост|общие)/i.test(t);
}

/* Подземная часть: блоки OBC/TK, цокольные/подвальные листы — этаж 00 (если этаж в заголовке не указан) */
const isUnderKey = k => /OBC\d/.test(k) || /^TK-?[A-Z]{1,3}-?\d/.test(k);
function markUnderground() {
  for (const P of S.pages) {
    if (!P.isPlan || (P.floors && P.floors.length)) continue;
    const under = P.occ.some(o => o.fam === 'block' && isUnderKey(o.key)) || /цокол|подвал|техподпол|подземн/i.test(P.title || '');
    if (under) { P.floors = [0]; P.mult = P.multAuto = 1; P.under = true; }
  }
}
/* Заголовки схем на поле листа (крупный текст вне штампа). На одном листе может быть несколько схем —
   например, «Схема расположения плит перекрытия 2-го этажа», «…3-го этажа», «…кровли»: каждая — своя зона. */
function fieldTitles(segs, W, H) {
  const inStamp = s => s.x0 > W - 195 * MM && s.y0 > H - 62 * MM;
  const body = segs.filter(s => s.o === 0 && !inStamp(s));
  if (!body.length) return [];
  const fss = body.map(s => s.fs).sort((a, b) => a - b);
  const med = fss[Math.floor(fss.length / 2)];
  return body.map(s => ({...s, str: cyrize(s.str).replace(/\s+/g, ' ').trim()}))
    .filter(s => s.fs >= 1.4 * med && s.str.length >= 8 && s.str.length < 200 && /(схем|план)/i.test(s.str) && isPlanTitle(s.str) && !/блокировк/i.test(s.str))
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}
function zoneOf(zs, cx, cy) {
  // ближайший заголовок выше точки: по горизонтали — расстояние до текста заголовка (0, если точка под ним), по вертикали — с весом 0,5 (v3.1.3)
  const above = zs.map((z, i) => ({z, i})).filter(x => x.z.y0 <= cy);
  if (!above.length) return zs.map((z, i) => ({i, d: Math.abs(z.y0 - cy)})).sort((a, b) => a.d - b.d)[0].i;
  const score = z => Math.max(0, z.x0 - cx, cx - z.x1) + 0.5 * (cy - z.y0);
  return above.sort((a, b) => score(a.z) - score(b.z))[0].i;
}
/* на поле листа отметки перечислены (+11.790, 14.800, …), а в штампе — диапазоном (+8.780...+23.830): берём перечисленные (v3.1.3) */
function exactElevs(field, stamp) { const f = elevationsOf(field), s = elevationsOf(stamp); return f.list.length > 1 && !f.range && s.range; }
const hasLevelInfo = t => floorsFromTitle(t).length > 0 || elevationsOf(t).list.length > 0 || /кровл|кровельн/i.test(t);
function setTitleInfo(P, t) {
  P.title = t;
  P.floors = floorsFromTitle(t);
  if (!P.floors.length && /кровл|кровельн/i.test(t)) P.floors = ['кровля'];
  P.mult = P.multAuto = multFromTitle(t);
}
async function processPage(page, P, stop) {
  const {items, W, H} = await extractItems(page);
  P.W = W; P.H = H;
  P.noText = items.length === 0;
  const segs = buildSegments(items);
  P.title = pageTitle(segs, W, H);
  P.floors = floorsFromTitle(P.title);
  if (!P.floors.length && /кровл|кровельн/i.test(P.title)) P.floors = ['кровля'];
  P.mult = P.multAuto = multFromTitle(P.title);
  P.tables = [];
  const rows = [];
  // якорь таблицы — слово «Наименование» (в т.ч. разбитое на отдельные буквы или с латинскими буквами-двойниками)
  const isAnchor = t => /наим[её]новани|наимен\.|^наим\.?$/i.test(cyrize(t).replace(/\s+/g, ''));
  let anchors = items.filter(i => i.o === 0 && isAnchor(i.str));
  if (!anchors.length) anchors = segs.filter(sg => sg.o === 0 && isAnchor(sg.str) && sg.str.replace(/\s+/g, '').length < 16)
    .map(sg => ({...sg.items[0], str: sg.str, x0: sg.x0, x1: sg.x1, y0: sg.y0, y1: sg.y1, fs: sg.fs}));
  if (anchors.length) {
    let img = null;
    try { img = await renderInk(page, W, H); } catch (e) { console.warn('render', e); }
    for (const a of anchors) {
      const cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2;
      if (P.tables.some(t => cx > t.bbox[0] && cx < t.bbox[2] && cy > t.bbox[1] && cy < t.bbox[3])) continue;
      let T = img ? tableFromLines(a, items, img) : null;
      if (!T) T = tableFromText(a, segs);
      if (!T) continue;
      const res = parseTable(T, items, segs, P, stop);
      res.rows.forEach(r => { r.tableNo = P.tables.length; });
      P.tables.push(res.tbl);
      rows.push(...res.rows);
    }
    img = null;
  }
  // марки вне таблиц и штампа
  const inTable = (x, y) => P.tables.some(t => x > t.bbox[0] - 2 && x < t.bbox[2] + 2 && y > t.bbox[1] - 2 && y < t.bbox[3] + 2);
  const inStamp = (x, y) => x > W - 192 * MM && y > H - 60 * MM;
  P.occ = [];
  for (const s of segs) {
    const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
    if (inTable(cx, cy) || inStamp(cx, cy)) continue;
    const marks = findMarks(s.str, stop);
    if (!marks.length) continue;
    // «Панель PNF-10A», «Плита Pk-…» — подпись изделия, а не текст примечания
    const isLabel = /^\s*(панел[ьи]|блок|плит[аы]|перегородк[аи]|парапет|вентблок|изделие)\s+\S+\s*$/i.test(s.str);
    const isNote = !isLabel && /[а-яё]{5,}/.test(s.str.replace(/[А-ЯЁA-Z][а-яё]*/g, m => m.length > 4 ? m.toLowerCase() : m)) && s.str.length > 12;
    for (const m of marks) {
      // марка внутри фразы («…при ВТ69.29-O.L.S. необходимости…») — это текст примечания, а не подпись элемента
      const before = s.str.slice(0, m.index).trim().split(' ').pop() || '', after = s.str.slice(m.index + m.raw.length);
      const inPhrase = /^\.(\s|$)/.test(after) || /^[а-яё]{3,}[,.]?$/.test(before) || /^\s+[а-яё]{3,}/.test(after);
      let bb = [s.x0, s.y0, s.x1, s.y1];
      if (s.o === 0 && s.str.length > m.raw.length + 1) {
        const k0 = m.index / s.str.length, k1 = (m.index + m.raw.length) / s.str.length;
        bb = [s.x0 + (s.x1 - s.x0) * k0, s.y0, s.x0 + (s.x1 - s.x0) * k1, s.y1];
      }
      P.occ.push({raw: m.raw, sfx: m.sfx || '', key: m.key, pre: m.pre, fam: m.fam, cls: m.cls, bbox: bb, auto: isNote || inPhrase ? 'out' : 'in', user: null, ctx: s.str, ord: null});
    }
  }
  // шифр серии над маркой блока: строкой выше «1305-5», ниже «BU58-3.24L-1» → наименование «1305-5BU58-3.24L-1»
  // (как приписка «(U)» — входит в наименование, но не в ключ сверки со спецификацией)
  const pfxSegs = segs.filter(s => /^\d{3,6}\s*-\s*\d{1,3}$/.test(s.str.trim()));
  if (pfxSegs.length) for (const o of P.occ) {
    if (o.fam !== 'block' || /^\d{2,6}-/.test(o.raw)) continue;
    const h = o.bbox[3] - o.bbox[1];
    let best = null, bd = Infinity;
    for (const s of pfxSegs) {
      const gap = o.bbox[1] - s.y1;
      if (gap < -0.3 * h || gap > 2.2 * Math.max(h, s.fs)) continue; // строкой выше, не дальше двух строк
      if (!(s.x0 < o.bbox[2] && s.x1 > o.bbox[0])) continue; // по горизонтали над маркой
      if (gap < bd) { bd = gap; best = s; }
    }
    if (best) o.pfx = best.str.replace(/\s+/g, ''); // как в КЖ: «1305-5BU58-3.24L-1» (как «1003-7BU58…»)
  }
  // заголовки на поле листа: несколько — лист делится на зоны; один — уточняет этажи/отметки, если в штампе их нет
  const ft = fieldTitles(segs, W, H);
  P.fieldTitles = ft.map(t => t.str);
  if (ft.length >= 2) {
    P.zones = ft.map(t => ({str: t.str, x0: t.x0, x1: t.x1, y0: t.y0}));
    for (const o of P.occ) o.z = zoneOf(P.zones, (o.bbox[0] + o.bbox[2]) / 2, (o.bbox[1] + o.bbox[3]) / 2);
  } else if (ft.length === 1 && (!P.title || (hasLevelInfo(ft[0].str) && !hasLevelInfo(P.title)) || exactElevs(ft[0].str, P.title))) {
    setTitleInfo(P, ft[0].str);
  }
  P.specRows = rows.length;
  return rows;
}

/* Таблица, все строки которой уже есть в другой (большей) спецификации, — её копия (например, спецификация на листе схемы
   и та же спецификация в сводных листах). Такие строки не учитываются, чтобы не задваивать количество. */
function markDuplicateSpecs() {
  const sig = r => [normTxt(r.section).replace(/,/g, '.').replace(/\s/g, ''), normTxt(r.pos), r.key || normTxt(r.name), r.qty].join('|');
  const tables = {};
  for (const r of S.rows) (tables[r.page + '|' + r.specTitle + '|' + r.tableNo] ||= []).push(r);
  const list = Object.values(tables).sort((a, b) => b.length - a.length);
  for (let i = 0; i < list.length; i++) {
    const A = list[i];
    if (A[0].dupOf !== undefined) continue;
    for (let j = 0; j < i; j++) {
      const B = list[j];
      if (B[0].page === A[0].page || B[0].dupOf !== undefined) continue;
      const bs = new Set(B.map(sig));
      if (A.length >= 2 && A.every(r => bs.has(sig(r)))) { A.forEach(r => { r.dupOf = B[0].page; r.excluded = true; }); break; }
    }
  }
}

/* ================= Загрузка ================= */
function busy(on, text, frac) {
  $('#busy').classList.toggle('on', !!on);
  if (text) $('#busyText').textContent = text;
  if (frac !== undefined) $('#busyBar').style.width = Math.round(frac * 100) + '%';
}
async function openFiles(fileList) {
  if (APP.view !== 'tool') return;
  const files = [...fileList].filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (!files.length) return;
  if (S.pages.length && !await askUser('Загрузить новый альбом? Текущая сверка и принятые решения будут сброшены.')) return;
  busy(true, 'Загрузка модуля чтения PDF…', 0);
  try {
    await loadPdfjs();
  } catch (e) {
    busy(false); await tellUser('Не удалось запустить модуль чтения PDF в этом браузере: ' + e.message + '\nОткройте файл в актуальной версии Chrome, Edge, Firefox или Яндекс Браузера.'); return;
  }
  Object.assign(S, {files: [], pages: [], rows: [], decisions: {}, disc: [], groupOv: {}, nextRowId: 1});
  orderHistory.length = 0; lastMoved = null;
  const stop = stopSet();
  let total = 0;
  const docs = [];
  for (const f of files) {
    try {
      const data = new Uint8Array(await f.arrayBuffer());
      const doc = await pdfjs.getDocument({data, isEvalSupported: false, useSystemFonts: true}).promise;
      docs.push({f, doc}); total += doc.numPages;
    } catch (e) { await tellUser(`Не удалось открыть «${f.name}»: ${e.message}`); }
  }
  let done = 0;
  for (const {f, doc} of docs) {
    const fi = S.files.length;
    S.files.push({name: f.name, doc});
    for (let n = 1; n <= doc.numPages; n++) {
      busy(true, `Читаю «${f.name}»: лист ${n} из ${doc.numPages}…`, done / total);
      await sleep(0);
      const P = {idx: S.pages.length, fi, n, title: '', isPlan: false, tables: [], occ: [], mult: 1};
      S.pages.push(P);
      try {
        const page = await doc.getPage(n);
        const rows = await processPage(page, P, stop);
        S.rows.push(...rows);
        if (P.zones && P.zones.length >= 2) { // каждая схема листа — отдельная строка на вкладке «Листы»
          const all = P.occ, base = {...P};
          P.zones.forEach((z, k) => {
            const Z = k === 0 ? P : {...base, idx: S.pages.length, tables: [], specRows: 0};
            Z.zone = k; Z.zoneCount = P.zones.length; Z.stampTitle = base.title;
            Z.occ = all.filter(o => o.z === k);
            setTitleInfo(Z, z.str);
            if (k > 0) S.pages.push(Z);
          });
        }
        page.cleanup();
      } catch (e) { console.error(e); P.error = e.message; }
      done++;
    }
  }
  markDuplicateSpecs();
  S.album = files.map(f => f.name.replace(/\.pdf$/i, '')).join(' + ');
  $('#albumName').textContent = S.album;
  // тип листа: по названию, иначе по количеству марок
  const prefixes = allowedPrefixes();
  for (const P of S.pages) {
    const n = P.occ.filter(o => prefixes.has(o.cls)).length;
    P.ptype = P.title ? (isPlanTitle(P.title) ? planType(P.title) : 'none') : (n >= 3 ? 'scheme' : 'none');
    P.isPlan = P.ptype !== 'none';
  }
  // отметки в названиях монтажных планов: «+14.800, +17.810» → 2; «+20.820...+26.840» → 3 (по шагу этажа)
  const elevs = S.pages.map(P => ({P, e: elevationsOf(P.title)}));
  // шаг этажа — по заголовкам, где перечислены несколько отметок подряд («+8.980, 11.990, 15.000…»)
  const steps = [];
  for (const {e} of elevs) if (!e.range && e.list.length > 1) for (let i = 1; i < e.list.length; i++) { const d = e.list[i] - e.list[i - 1]; if (d >= 2.4 && d <= 4.5) steps.push(d); }
  steps.sort((a, b) => a - b);
  let step = steps.length ? steps[Math.floor(steps.length / 2)] : Infinity;
  if (!isFinite(step)) {
    const singles = [...new Set(elevs.flatMap(x => x.e.list))].sort((a, b) => a - b);
    for (let i = 1; i < singles.length; i++) { const d = singles[i] - singles[i - 1]; if (d >= 2.4 && d < step) step = d; }
  }
  for (const {P, e} of elevs) {
    if (!P.isPlan || (P.floors && P.floors.length) || !e.list.length) continue;
    let list = e.list;
    if (e.range && isFinite(step)) { const [a, b] = e.list; const n = Math.round((b - a) / step) + 1; if (n > 1 && n < 100) list = Array.from({length: n}, (_, i) => a + i * step); }
    P.floors = list.map(v => (v >= 0 ? '+' : '') + v.toFixed(3)); P.mult = P.multAuto = list.length;
  }
  busy(false);
  $('#drop').style.display = 'none';
  $('#exportBtn').disabled = false;
  $('#saveBtn').disabled = false;
  markUnderground();
  recompute();
  showTab(S.disc.length ? 'disc' : 'pages');
  if (typeof afterAlbumLoaded === 'function') afterAlbumLoaded();
}

/* ================= Сверка ================= */
/* Классы марок: из спецификаций + известные семейства (всегда) + добавленные в настройках */
function specClasses() {
  const set = new Set();
  for (const r of S.rows) if (!r.excluded && r.key) set.add(classOf(r.key));
  for (const p of S.settings.extra.split(/[,;\s]+/)) if (p.trim()) set.add(normMark(p.trim()));
  return set;
}
function allowedPrefixes() {
  const set = specClasses();
  for (const f of Object.keys(FAM_GROUP)) set.add(f);
  return set;
}
const occOn = o => (o.user || o.auto) === 'in';
const pageLabel = idx => { const P = S.pages[idx]; if (!P) return ''; const z = P.zoneCount ? `.${P.zone + 1}` : ''; return S.files.length > 1 ? `${S.files[P.fi].name.replace(/\.pdf$/i, '')} л.${P.n}${z}` : `л.${P.n}${z}`; };
const scopeLabel = sc => sc === 'all' ? 'весь альбом' : 'лист ' + pageLabel(+sc.slice(1)).replace(/^л\./, '');
const normTxt = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const spellForm = s => latinize(String(s || '').toUpperCase()).replace(/[–—−‐‑]/g, '-').replace(/(^|[-.])O(?=[-.\d]|$)/g, '$10').replace(/[\s-]+/g, '');

function keyGroup(key, rows) {
  if (S.groupOv[key]) return S.groupOv[key];
  const cnt = {};
  for (const r of rows) if (r.key === key) { const g = rowGroup(r); cnt[g] = (cnt[g] || 0) + 1; }
  let best = null;
  for (const g in cnt) if (!best || cnt[g] > cnt[best]) best = g;
  if (best) return best;
  if (famOf(key)) return FAM_GROUP[famOf(key)];
  const pre = prefixOf(key);
  const cp = {};
  for (const r of rows) if (r.key && prefixOf(r.key) === pre) { const g = rowGroup(r); cp[g] = (cp[g] || 0) + 1; }
  for (const g in cp) if (!best || cp[g] > cp[best]) best = g;
  return best || classifyPrefix(pre) || 'other';
}

function effectiveRows() {
  // применяем решения по распознаванию, атрибутам и написанию
  const rows = S.rows.filter(r => !r.excluded).map(r => ({...r, changes: [...r.edits.map(e => `${e.field}: «${e.from ?? ''}» → «${e.to ?? ''}» (вручную)`)]}));
  const byKey = {};
  rows.forEach(r => { if (r.key) (byKey[r.key] ||= []).push(r); });
  for (const d of S.disc) {
    const dec = decOf(d);
    if (!dec || !dec.choice) continue;
    if (d.type === 'parse') {
      const r = rows.find(x => x.id === d.rowId);
      if (!r) continue;
      if (dec.choice === 'value' && dec.value !== '' && !isNaN(+dec.value)) { r.qty = +dec.value; r.changes.push(`Кол-во указано при сверке: ${dec.value}`); }
      if (dec.choice === 'remove') r._remove = 'Строка исключена (кол-во не распознано)';
    } else if (d.type === 'attr' && dec.choice.startsWith('v')) {
      const v = d.variants[+dec.choice.slice(1)];
      for (const r of byKey[d.key] || []) {
        const cur = d.field === 'mass' ? r.mass : r[d.field];
        if ((d.field === 'mass' ? cur : normTxt(cur)) !== (d.field === 'mass' ? v.value : normTxt(v.value))) {
          r.changes.push(`${d.fieldName}: «${d.field === 'mass' ? fmtN(cur) : cur}» → «${d.field === 'mass' ? fmtN(v.value) : v.value}»`);
          if (d.field === 'mass') { r.mass = v.value; } else r[d.field] = v.value;
        }
      }
    } else if (d.type === 'spell' && dec.choice.startsWith('v')) {
      const v = d.variants[+dec.choice.slice(1)];
      for (const r of byKey[d.key] || []) if (r.mark !== v.value) { r.changes.push(`Марка: «${r.mark}» → «${v.value}»`); r.mark = v.value; }
    }
  }
  return rows.filter(r => !r._remove);
}

/* ================= Порядок блоков на плане ================= */
function serpOrder(list, mode) {
  if (!list.length) return [];
  const sorted = [...list].sort((a, b) => a.cy - b.cy);
  const range = sorted[sorted.length - 1].cy - sorted[0].cy;
  const thr = Math.max(0.25 * range, 15 * MM); // разрыв между рядами
  const rows = [];
  let cur = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].cy - sorted[i - 1].cy > thr) { rows.push(cur); cur = []; }
    cur.push(sorted[i]);
  }
  rows.push(cur);
  const out = [];
  rows.forEach((r, i) => { r.sort((a, b) => a.cx - b.cx); if (mode !== 'rows' && i % 2 === 1) r.reverse(); out.push(...r); });
  return out;
}
/* ===== Уровни (этажи) и источник изделий =====
   Каждая копия листа (множитель) — это уровень: номер этажа или «кровля». Отметки монтажных планов переводятся в этаж
   по таблице «отметка → этаж», собранной из заголовков, где указаны и этаж, и отметка (кладочные планы, схемы плит).
   Для каждого вида изделия и каждого уровня берётся ровно один лист — по приоритету типов листов. */
const SRC_ORDER = {
  pk: ['slab', 'kl', 'mont', 'scheme'],
  pp: ['scheme', 'mont', 'kl', 'slab'], vbk: ['scheme', 'mont', 'kl', 'slab'],
  block: ['kl', 'scheme', 'slab', 'mont'], pns: ['kl', 'scheme', 'slab', 'mont'], vsp: ['kl', 'scheme', 'slab', 'mont'], npk: ['kl', 'scheme', 'slab', 'mont'],
  mop: ['kl', 'scheme', 'mont', 'slab'], dn: ['kl', 'mont', 'scheme', 'slab'], _: ['kl', 'mont', 'scheme', 'slab']
};
const srcClass = P => P.ptype === 'scheme' && /плит/i.test(P.title || '') ? 'slab' : P.ptype;
const famKey = o => o.fam || ('c:' + o.cls);
function buildLevels() {
  const map = [];
  for (const P of S.pages) {
    if (!P.isPlan) continue;
    const fl = P.floors || [];
    if (!fl.length || !fl.every(f => typeof f === 'number' || f === 'кровля')) continue;
    const e = elevationsOf(P.title);
    let list = e.list;
    if (e.range && list.length === 2 && fl.length > 2) list = fl.map((_, i) => e.list[0] + (e.list[1] - e.list[0]) * i / (fl.length - 1));
    if (list.length === fl.length) list.forEach((v, i) => map.push([v, fl[i]]));
  }
  S.elevMap = map;
  const lv = f => {
    if (typeof f === 'number' || f === 'кровля') return f;
    if (/^\d+$/.test(String(f))) return +f;
    if (/^[+-]?\d+[.,]\d{3}$/.test(String(f))) {
      const v = parseFloat(String(f).replace(',', '.'));
      let best = null, bd = 0.45; // ± 0,45 м — меньше половины высоты этажа
      for (const [e, fl] of map) { const d = Math.abs(e - v); if (d < bd) { bd = d; best = fl; } }
      if (best !== null) return best;
    }
    return null;
  };
  for (const P of S.pages) {
    const copies = Math.max(1, Math.round(P.mult || 1));
    const fl = P.floors || [];
    P.levels = Array.from({length: copies}, (_, c) => {
      const v = fl.length === copies ? lv(fl[c]) : null;
      return v === null ? 'z' + P.idx + '.' + c : v; // «z…» — уровень не определён (этаж не указан)
    });
  }
}
function chooseSources(allowed) {
  buildLevels();
  const hasKl = S.pages.some(P => P.isPlan && P.ptype === 'kl');
  const cand = {};
  for (const P of S.pages) {
    if (!P.isPlan) continue;
    const cnt = {};
    for (const o of P.occ) if (occOn(o) && allowed.has(o.cls)) { const f = famKey(o); cnt[f] = (cnt[f] || 0) + 1; }
    for (const f in cnt) {
      const fam = f.startsWith('c:') ? '_' : f;
      if (hasKl && ['block', 'pns', 'vsp', 'npk', 'mop'].includes(fam) && P.ptype === 'mont') continue; // на монтажных планах блоки и перегородки — подложка
      let order = SRC_ORDER[fam] || SRC_ORDER._;
      const pref = S.settings.src[fam];
      if (pref && pref !== 'auto') order = [pref, ...order.filter(x => x !== pref)];
      const rk = order.indexOf(srcClass(P));
      for (const L of new Set(P.levels.map(String))) (cand[f + '|' + L] ||= []).push({idx: P.idx, rank: rk < 0 ? 9 : rk, n: cnt[f]});
    }
  }
  S.srcBest = {};
  for (const k in cand) S.srcBest[k] = cand[k].sort((a, b) => a.rank - b.rank || b.n - a.n || a.idx - b.idx)[0].idx;
}
/* Считается ли марка на этой копии листа: ручная отметка или лист выбран источником для её вида и уровня */
const copyCounted = (P, o, c, allowed) => P.isPlan && allowed.has(o.cls) && o.user !== 'out' &&
  (o.user === 'in' || (occOn(o) && P.levels && S.srcBest && S.srcBest[famKey(o) + '|' + String(P.levels[c])] === P.idx));
const counted = (P, o, allowed) => !!(P.levels && P.levels.some((_, c) => copyCounted(P, o, c, allowed)));
const copiesCounted = (P, o, allowed) => P.levels ? P.levels.filter((_, c) => copyCounted(P, o, c, allowed)).length : 0;
/* Где считается марка, если не на этом листе */
function countedWhere(P, o) {
  const pages = new Set();
  for (const L of P.levels || []) { const i = S.srcBest && S.srcBest[famKey(o) + '|' + String(L)]; if (i !== undefined && i !== P.idx) pages.add(pageLabel(i)); }
  return [...pages];
}
function layoutPage(P, allowed) {
  const items = P.occ.map((o, k) => ({o, k, cx: (o.bbox[0] + o.bbox[2]) / 2, cy: (o.bbox[1] + o.bbox[3]) / 2}))
    .filter(x => counted(P, x.o, allowed));
  P.occ.forEach(o => { o.num = null; o.blk = null; });
  let seq = serpOrder(items.filter(x => x.o.fam === 'block'), S.settings.order);
  if (P.manualOrder && P.manualOrder.length) { // порядок, заданный вручную на вкладке «Порядок блоков»
    const pos = new Map(P.manualOrder.map((k, i) => [k, i]));
    const known = seq.filter(x => pos.has(x.k)).sort((a, b) => pos.get(a.k) - pos.get(b.k));
    seq = known.concat(seq.filter(x => !pos.has(x.k))); // новые блоки (например, включённые на листе) — в конец
  }
  P.seq = seq.map((x, i) => { x.o.num = i + 1; return {k: x.k, num: i + 1, pns: [], vsp: [], npk: []}; });
  const loose = [];
  for (const x of items.filter(x => x.o.fam === 'pns' || x.o.fam === 'vsp' || x.o.fam === 'npk')) {
    let best = -1, bd = Infinity;
    const ov = P.attach && P.attach[x.k]; // перенесено вручную к другому блоку
    if (ov !== undefined) best = seq.findIndex(b => b.k === ov);
    if (best < 0) seq.forEach((b, i) => { const d = Math.abs(b.cx - x.cx) + 0.35 * Math.abs(b.cy - x.cy); if (d < bd) { bd = d; best = i; } });
    if (best < 0) { loose.push(x); continue; }
    x.o.blk = best + 1;
    P.seq[best][x.o.fam].push(x);
  }
  P.seq.forEach(b => { for (const f of ['pns', 'vsp', 'npk']) b[f] = b[f].sort((a, c) => a.cy - c.cy || a.cx - c.cx).map(x => x.k); });
  // прочие изделия на плане (перегородки МОП, плиты и т.д.) — тем же обходом
  P.pieces = serpOrder(items.filter(x => !['block', 'pns', 'vsp', 'npk'].includes(x.o.fam)).concat(loose), S.settings.order).map(x => x.k);
}

function recompute() {
  const st = S.settings;
  const disc = [];
  const stop = stopSet();
  // 1. распознавание
  for (const r of S.rows) {
    if (r.excluded) continue;
    if (r.qty === null || r.qty === undefined || isNaN(r.qty))
      disc.push({id: 'parse|' + r.id, type: 'parse', rowId: r.id, key: r.key, mark: r.mark || r.name, group: rowGroup(r), scope: 'p' + r.page,
        text: `Строка «${r.pos ? 'поз. ' + r.pos + ', ' : ''}${r.name || r.mark}» — в графе «Кол.» прочитано: «${r.qtyRaw || 'пусто'}»`, pages: [r.page]});
  }
  // 2. атрибуты и написание
  const act = S.rows.filter(r => !r.excluded && r.key);
  const byKey = {};
  act.forEach(r => (byKey[r.key] ||= []).push(r));
  for (const key in byKey) {
    const rs = byKey[key];
    for (const [field, fname] of [['name', 'Наименование'], ['desig', 'Обозначение'], ['mass', 'Масса ед., кг']]) {
      const vars = [];
      for (const r of rs) {
        const v = r[field];
        if (v === null || v === undefined || v === '') continue;
        const k = field === 'mass' ? String(v) : normTxt(v);
        let e = vars.find(x => x.k === k);
        if (!e) { e = {k, value: v, rows: [], pages: new Set()}; vars.push(e); }
        e.rows.push(r.id); e.pages.add(r.page);
      }
      if (vars.length > 1) disc.push({id: `attr|${key}|${field}`, type: 'attr', key, mark: rs[0].mark, field, fieldName: fname, group: keyGroup(key, act), scope: 'all',
        variants: vars.map(v => ({value: v.value, rows: v.rows, pages: [...v.pages]})), pages: [...new Set(rs.map(r => r.page))]});
    }
  }
  const spells = {};
  const addSpell = (key, raw, where) => {
    const f = spellForm(raw);
    const m = (spells[key] ||= {});
    (m[f] ||= {value: raw, n: 0, where: new Set()}).n++;
    m[f].where.add(where);
  };
  act.forEach(r => addSpell(r.key, r.mark, 'спец. ' + pageLabel(r.page)));
  const prefixes = allowedPrefixes();
  chooseSources(prefixes);
  for (const P of S.pages) if (P.isPlan) for (const o of P.occ) if (counted(P, o, prefixes)) addSpell(o.key, o.raw, 'план ' + pageLabel(P.idx));
  for (const key in spells) {
    const vs = Object.values(spells[key]);
    if (vs.length > 1) disc.push({id: 'spell|' + key, type: 'spell', key, mark: vs[0].value, group: keyGroup(key, act), scope: 'all',
      variants: vs.map(v => ({value: v.value, n: v.n, where: [...v.where]})), pages: []});
  }
  S.disc = disc; // временно, чтобы effectiveRows учёл решения выше
  // 3. количества
  const eff = effectiveRows();
  const pagesWithSpec = new Set(eff.filter(r => r.page !== null).map(r => r.page));
  const sheetScope = idx => (st.mode === 'sheet' && S.pages[idx].isPlan && pagesWithSpec.has(idx)) ? 'p' + idx : 'all';
  const spec = {}, plan = {};
  for (const r of eff) {
    if (!r.key) continue;
    const sc = r.page === null ? 'all' : sheetScope(r.page);
    const e = ((spec[sc] ||= {})[r.key] ||= {qty: 0, rows: [], pages: new Set(), mark: r.mark});
    e.qty += r.qty || 0; e.rows.push(r.id); e.pages.add(r.page);
  }
  const anyPlan = S.pages.some(P => P.isPlan);
  const specCls = specClasses(); // «нет в спецификации» — только для классов марок, которые в спецификациях вообще есть
  S.scopeOf = sheetScope;
  S.planInfo = {};
  for (const P of S.pages) {
    if (!P.isPlan) continue;
    layoutPage(P, prefixes);
    const sc = sheetScope(P.idx);
    for (const o of P.occ) {
      if (!counted(P, o, prefixes)) continue;
      const e = ((plan[sc] ||= {})[o.key] ||= {qty: 0, by: {}, mark: o.raw});
      const inf = (S.planInfo[o.key] ||= {raw: o.raw, pages: []});
      if (!inf.pages.includes(P.idx)) inf.pages.push(P.idx);
      e.qty += copiesCounted(P, o, prefixes) * (P.mult || 0) / P.levels.length;
      (e.by[P.idx] ||= {n: 0, mult: P.mult}).n++;
    }
  }
  // порядок первого появления на планах — для сортировки «Сводной»
  S.planFirst = {};
  let nf = 0;
  const first = k => { if (!(k in S.planFirst)) S.planFirst[k] = nf++; };
  for (const P of S.pages) if (P.isPlan && P.seq) {
    P.seq.forEach(b => { first(P.occ[b.k].key); b.pns.forEach(i => first(P.occ[i].key)); b.vsp.forEach(i => first(P.occ[i].key)); b.npk.forEach(i => first(P.occ[i].key)); });
    P.pieces.forEach(i => first(P.occ[i].key));
  }
  const scopes = new Set([...Object.keys(spec), ...Object.keys(plan)]);
  S.planQty = {}; // key -> qty суммарно (для сводной)
  for (const sc of scopes) {
    const sp = spec[sc] || {}, pl = plan[sc] || {};
    for (const key of new Set([...Object.keys(sp), ...Object.keys(pl)])) {
      const g = keyGroup(key, eff);
      const s = sp[key], p = pl[key];
      if (p) S.planQty[key] = (S.planQty[key] || 0) + p.qty;
      if (!st.check[g]) continue;
      const planBy = p ? Object.entries(p.by).map(([pi, v]) => ({page: +pi, n: v.n, mult: v.mult})) : [];
      const base = {key, mark: (s || p).mark, group: g, scope: sc, specQty: s ? s.qty : 0, planQty: p ? p.qty : 0, specRows: s ? s.rows : [], planBy,
        pages: [...new Set([...(s ? [...s.pages] : []), ...planBy.map(x => x.page)])].filter(x => x !== null)};
      if (s && p && Math.abs(s.qty - p.qty) > 1e-9) disc.push({...base, id: `qty|${sc}|${key}`, type: 'qty'});
      else if (s && !p && anyPlan) disc.push({...base, id: `noplan|${sc}|${key}`, type: 'noplan'});
      else if (!s && p && specCls.has(classOf(key))) disc.push({...base, id: `nospec|${sc}|${key}`, type: 'nospec'});
    }
  }
  const order = {qty: 0, nospec: 1, noplan: 2, attr: 3, parse: 4, spell: 5};
  disc.sort((a, b) => order[a.type] - order[b.type] || GROUPS.findIndex(g => g.id === a.group) - GROUPS.findIndex(g => g.id === b.group) || String(a.key).localeCompare(String(b.key), 'ru', {numeric: true}));
  S.disc = disc;
  updateCounts();
  renderCurrent();
}

/* Кладочный план достовернее спецификации: если решение не выбрано, берём данные плана */
function defaultChoice(d) {
  if (d.type === 'qty') return 'plan';
  if (d.type === 'nospec') return 'add';
  if (d.type === 'noplan') return 'remove';
  if (d.type === 'spell') { const i = d.variants.findIndex(v => v.where.some(w => w.startsWith('план'))); return i >= 0 ? 'v' + i : null; }
  return null;
}
function decOf(d) {
  const x = S.decisions[d.id];
  if (x && x.choice) return x;
  const c = defaultChoice(d);
  return c ? {...(x || {}), choice: c, auto: true} : (x || {});
}

/* Итоговые исправленные строки */
function correctedRows() {
  const rows = effectiveRows();
  const removed = [];
  const pagesWithSpec = new Set(rows.filter(r => r.page !== null).map(r => r.page));
  const sheetScope = idx => (S.settings.mode === 'sheet' && idx !== null && S.pages[idx].isPlan && pagesWithSpec.has(idx)) ? 'p' + idx : 'all';
  for (const d of S.disc) {
    const dec = decOf(d);
    if (!dec || !dec.choice) continue;
    const inScope = rows.filter(r => r.key === d.key && sheetScope(r.page) === d.scope && !r._remove);
    if (d.type === 'qty') {
      const target = dec.choice === 'spec' ? d.specQty : dec.choice === 'plan' ? d.planQty : (dec.value !== '' && !isNaN(+dec.value) ? +dec.value : null);
      if (target === null || !inScope.length) continue;
      const sum = inScope.reduce((a, r) => a + (r.qty || 0), 0);
      if (Math.abs(sum - target) > 1e-9) {
        const r = inScope[inScope.length - 1];
        const was = r.qty;
        r.qty = (r.qty || 0) + (target - sum);
        r.changes.push(inScope.length > 1 ? `Кол-во: ${fmtN(was)} → ${fmtN(r.qty)} (итого по марке ${fmtN(sum)} → ${fmtN(target)})` : `Кол-во: ${fmtN(was)} → ${fmtN(r.qty)}`);
      }
    } else if (d.type === 'noplan' && dec.choice === 'remove') {
      inScope.forEach(r => { r._remove = 'Исключено: нет на планах'; removed.push(r); });
    } else if (d.type === 'nospec' && dec.choice === 'add') {
      const q = dec.qty !== undefined && dec.qty !== '' && !isNaN(+dec.qty) ? +dec.qty : d.planQty;
      rows.push({id: 'add|' + d.id, page: null, specTitle: 'Добавлено при сверке', section: '', pos: '', mark: dec.mark || d.mark, key: d.key,
        desig: dec.desig || '', name: dec.name || d.mark, qty: q, mass: dec.mass !== undefined && dec.mass !== '' ? parseNum(dec.mass) : null, note: '',
        groupOv: dec.group || d.group, groupAuto: d.group, added: true, changes: [`Добавлено по плану (${scopeLabel(d.scope)}): ${fmtN(q)} шт.`]});
    }
  }
  return {rows: rows.filter(r => !r._remove), removed};
}

/* ================= Интерфейс ================= */
let curTab = 'pages';
function showTab(t) {
  curTab = t;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('section.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-' + t));
  renderCurrent();
}
function renderCurrent() {
  const f = {pages: renderPages, order: renderOrder, specs: renderSpecs, disc: renderDisc, summary: renderSummary, settings: renderSettings, help: renderHelp}[curTab];
  if (f) f();
}
function updateCounts() {
  $('#cPages').textContent = S.pages.length;
  $('#cOrder').textContent = S.pages.reduce((a, P) => a + (P.isPlan && P.seq ? P.seq.length : 0), 0);
  $('#cSpecs').textContent = S.rows.filter(r => !r.excluded).length;
  const open = S.disc.filter(d => !decided(d) && !defaultChoice(d)).length;
  $('#cDisc').textContent = open ? `${open} / ${S.disc.length}` : S.disc.length;
  $('#cDisc').classList.toggle('bad', open > 0);
  let bad = 0;
  try { const C = compareData(); bad = C.blocks.reduce((a, g) => a + g.rows.filter(p => p.res !== 'совпадает').length, 0) + C.others.filter(o => o.res !== 'совпадает').length; } catch (e) { /* до загрузки */ }
  $('#cSum').textContent = bad;
  $('#cSum').classList.toggle('bad', bad > 0);
}
document.getElementById('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });

function needAlbum(el) {
  if (S.pages.length) return false;
  el.innerHTML = '';
  return true;
}

/* --- Листы --- */
function renderPages() {
  const el = $('#tab-pages');
  if (needAlbum(el)) return;
  const prefixes = allowedPrefixes();
  const noText = S.pages.filter(p => p.noText).length;
  let h = `<div class="card small">Для каждого этажа и вида изделия считается ровно один лист: плиты — со схемы расположения плит, иначе с кладочного плана этажа, иначе с монтажного; блоки, ПНС, ВСП и перегородки — с кладочного плана; парапеты и вентблоки — со схемы, иначе с монтажного плана. Так изделия не задваиваются. Если на листе несколько схем со своими заголовками (например, плиты 2-го, 3-го этажа и кровли), каждая идёт отдельной строкой: л.14.1, л.14.2… Этажи и множитель подставлены по заголовкам; отметки монтажных планов переведены в этажи по заголовкам кладочных планов и схем. Строка без этажа в справочник не сохранится — укажите этажи здесь.
    ${noText ? `<div class="warn-line" style="margin-top:6px">На ${noText} лист(ах) нет текстового слоя — текст сохранён линиями (часто бывает со шрифтами SHX из AutoCAD). Такие листы не читаются: пересохраните PDF с текстом (TrueType или «SHX как текст»).</div>` : ''}</div>
  <table class="grid"><thead><tr><th>Лист</th><th>Наименование листа</th><th>Тип листа</th><th>Этажи / отметки</th><th class="num">Множитель</th><th class="num">Марок на листе</th><th>Таблицы</th><th class="num">Строк спец.</th><th></th></tr></thead><tbody>`;
  for (const P of S.pages) {
    const n = P.occ.filter(o => S.srcBest && counted(P, o, prefixes)).length;
    const tb = P.tables.map(t => t.isSpec ? `<span class="badge b-ok" title="${esc(t.cols.join(' | '))}">спецификация${t.byLines ? '' : ' (без сетки)'}</span>` : `<span class="badge b-parse" title="${esc(t.cols.join(' | '))}">таблица</span>`).join(' ');
    h += `<tr><td class="mono">${esc(pageLabel(P.idx))}</td>
      <td>${esc(P.title) || '<span class="warn-line" title="Название в штампе не прочиталось — возможно, текст выведен линиями (SHX). Тип листа и этажи можно указать вручную.">не найдено — текст линиями?</span>'}${P.noText ? ' <span class="warn-line">нет текста</span>' : ''}${P.error ? ` <span class="warn-line">ошибка: ${esc(P.error)}</span>` : ''}</td>
      <td><select data-ptype="${P.idx}">${Object.entries(PTYPES).map(([k, v]) => `<option value="${k}" ${(P.ptype || 'none') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td><input style="width:120px" data-floors="${P.idx}" value="${esc(floorsText(P.floors))}" placeholder="напр. 5-6" ${P.isPlan ? '' : 'disabled'}></td>
      <td class="num"><input class="n" style="width:60px" data-mult="${P.idx}" value="${P.mult}" ${P.isPlan ? '' : 'disabled'}></td>
      <td class="num">${n || ''}</td><td>${tb}</td><td class="num">${P.specRows || ''}</td>
      <td><span class="link" data-open="${P.idx}">открыть</span></td></tr>`;
  }
  el.innerHTML = h + '</tbody></table>';
}
$('#tab-pages').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.ptype !== undefined) { const P = S.pages[+t.dataset.ptype]; P.ptype = t.value; P.isPlan = t.value !== 'none'; recompute(); renderPages(); }
  if (t.dataset.floors !== undefined) {
    const P = S.pages[+t.dataset.floors];
    P.floors = parseFloors(t.value);
    if (P.floors.length > 1) P.mult = P.floors.length;
    recompute(); renderPages(); return;
  }
  if (t.dataset.mult !== undefined) { const v = parseNum(t.value); S.pages[+t.dataset.mult].mult = v === null ? 1 : v; recompute(); }
});

/* --- Порядок блоков --- */
function renderOrder() {
  const el = $('#tab-order');
  if (needAlbum(el)) return;
  const plans = S.pages.filter(P => P.isPlan && P.seq);
  const st = S.settings;
  const fld = (k, label, ph, w) => `<label class="small" style="display:flex;flex-direction:column;gap:2px">${label}<input data-fld="${k}" value="${esc(st[k])}" placeholder="${esc(ph)}" style="width:${w}px;border:1px solid var(--line);border-radius:6px;padding:5px 8px"></label>`;
  let h = `<div class="card"><div class="row" style="align-items:flex-end;gap:14px">
      ${fld('project', 'Проект', 'напр. ЖК Северный', 220)}${fld('cipher1', 'Шифр проекта 1', 'напр. 10', 120)}${fld('cipher2', 'Шифр проекта 2', 'напр. 03', 120)}${fld('section', 'Секция', 'напр. 01', 100)}${fld('roofFloor', 'Этаж кровли (блоки)', 'напр. 10', 120)}
      <span class="small muted" style="flex:1;min-width:260px">Проект, шифры и секция определяют, куда сохранится альбом в справочнике (карточка = Шифр 1.Шифр 2, внутри — секции). Шифры и секция идут и в уникальный номер блока: Шифр 1.Шифр 2.Секция.Этаж.Расположение. Этаж и расположение берутся из кладочных планов. «Этаж кровли (блоки)» — номер этажа для блоков на кровле; у доборных изделий кровли (парапеты, вентблоки, плиты) этаж всегда «кровля». Значения запоминаются в этом браузере.</span>
    </div></div>
    <div class="card small">Блоки нумеруются от левого верхнего угла: верхний ряд слева направо, следующий ряд справа налево (по часовой стрелке)${S.settings.order === 'rows' ? ' — сейчас в настройках выбран обход «каждый ряд слева направо»' : ''}.
    Комплектация (ПНС — PNU/PNC, ВСП — PVT-01A…21B) привязана к ближайшему блоку на плане; щелчок по ПНС/ВСП — перенести к другому блоку. Кнопка «⇉ Применить ко всем этажам» у листа переносит его порядок блоков и привязку ПНС/ВСП на остальные этажи (блоки сопоставляются по месту на листе). Если нумерация листа должна начинаться не с 1 (например, блоки кровли — 13, 14), впишите начальный номер в поле «нумерация с» у заголовка листа. Чтобы поменять номер блока, впишите новый номер в колонку «№» и нажмите Enter (или используйте стрелки ▲ ▼) — остальные блоки перенумеруются. Проверить привязку можно на листе: номера блоков — оранжевые, комплектация — синие «→ №».</div>`;
  const changed = plans.filter(P => P.manualOrder || hasAttach(P)).length;
  if (plans.length) h += `<div class="order-bar${changed ? ' dirty' : ''}">
      <span class="ob-state">${changed ? `<span class="badge b-nospec">Порядок изменён вручную: ${changed} ${plural(changed, 'лист', 'листа', 'листов')}</span>` : '<span class="badge b-ok">Исходный порядок — от левого верхнего угла</span>'}</span>
      <span class="spacer" style="flex:1"></span>
      <button class="btn" data-undo ${orderHistory.length ? '' : 'disabled'} title="Отменить последнюю перестановку (Ctrl+Z)">↶ Отменить${orderHistory.length ? ` <span class="ob-n">${orderHistory.length}</span>` : ''}</button>
      <button class="btn ob-reset" data-reset-all ${changed ? '' : 'disabled'} title="Вернуть нумерацию от левого верхнего угла на всех листах">⟲ Вернуть исходный порядок</button>
    </div>`;
  if (!plans.length) h += `<div class="card empty">Нет листов-планов с объёмными блоками (марки с BU, BC, BT, BK, PMK, OBC, TK).</div>`;
  for (const P of plans) {
    if (!P.seq.length && !P.pieces.length) continue;
    h += `<h3 style="margin:18px 0 6px;font-size:15px">${esc(pageLabel(P.idx))} — ${esc(P.title || '')} <span class="link small" data-open="${P.idx}">открыть лист</span>
      ${P.mult !== 1 ? `<span class="muted small">× ${fmtN(P.mult)}</span>` : ''}
      ${P.seq.length ? `<label class="small muted" style="margin-left:10px;font-weight:400" title="С какого номера нумеровать блоки этого листа (например, 13 для блоков кровли)">нумерация с <input class="ord-start" type="number" min="1" data-start="${P.idx}" value="${P.numStart || 1}" style="width:56px;border:1px solid var(--line);border-radius:6px;padding:2px 6px"></label>` : ''}
      ${P.manualOrder ? `<span class="badge b-nospec" style="margin-left:8px">порядок изменён вручную</span>` : ''}
      ${hasAttach(P) ? `<span class="badge b-nospec" style="margin-left:8px">ПНС/ВСП перенесены: ${Object.keys(P.attach).length}</span>` : ''}
      ${P.manualOrder || hasAttach(P) ? ` <button class="btn small primary" data-apply="${P.idx}" title="Перенести этот порядок блоков и привязку ПНС/ВСП на все остальные этажи — по совпадающему расположению на листе">⇉ Применить ко всем этажам</button> <button class="btn small" data-reset="${P.idx}">⟲ Исходный порядок этого листа</button>` : ''}</h3>`;
    const hasNpk = P.seq.some(b => b.npk.length);
    if (P.seq.length) {
      h += `<table class="grid" style="max-width:1100px"><thead><tr><th class="num" style="width:120px">№</th><th>Марка блока</th><th>ПНС</th><th>ВСП</th>${hasNpk ? '<th>НПК</th>' : ''}</tr></thead><tbody>`;
      for (const b of P.seq) {
        const o = P.occ[b.k];
        const moved = lastMoved && lastMoved.pg === P.idx && lastMoved.k === b.k;
        h += `<tr${moved ? ' class="moved"' : ''}><td class="num" style="white-space:nowrap">
            <button class="btn small ord-btn" data-pg="${P.idx}" data-k="${b.k}" data-step="-1" title="Поднять на одну позицию" ${b.num === 1 ? 'disabled' : ''}>▲</button><button class="btn small ord-btn" data-pg="${P.idx}" data-k="${b.k}" data-step="1" title="Опустить на одну позицию" ${b.num === P.seq.length ? 'disabled' : ''}>▼</button>
            <input class="ord-in" type="number" min="${P.numStart || 1}" max="${P.seq.length + (P.numStart || 1) - 1}" data-pg="${P.idx}" data-k="${b.k}" value="${b.num + (P.numStart || 1) - 1}" title="Впишите новый номер и нажмите Enter"></td><td class="mono"><span class="link" data-open="${P.idx}" data-hl="${esc(o.key)}" title="На чертеже: ${esc((o.pfx || '') + o.raw + (o.sfx || ''))}">${esc(dispMark(o))}</span></td>
          <td>${b.pns.map(i => chipMv(P, i)).join('')}</td><td>${b.vsp.map(i => chipMv(P, i)).join('')}</td>${hasNpk ? `<td>${b.npk.map(i => chipMv(P, i)).join('')}</td>` : ''}</tr>`;
      }
      h += '</tbody></table>';
    }
    if (P.pieces.length) h += `<div class="small" style="margin-top:6px">Прочие изделия на листе по порядку: ${P.pieces.map(i => `<span class="chip">${esc(P.occ[i].raw)}</span>`).join('')}</div>`;
  }
  el.innerHTML = h;
}
let lastMoved = null;
const hasAttach = P => !!(P.attach && Object.keys(P.attach).length);
const chipMv = (P, i) => `<span class="chip ch-mv${P.attach && P.attach[i] !== undefined ? ' ch-man' : ''}" data-pg="${P.idx}" data-chip="${i}" title="Щелчок — перенести к другому блоку">${esc(P.occ[i].raw)}${P.attach && P.attach[i] !== undefined ? ' ✎' : ''}</span>`;
const oc = o => [(o.bbox[0] + o.bbox[2]) / 2, (o.bbox[1] + o.bbox[3]) / 2];
const saveOrderState = () => { if (typeof marksChanged === 'function') marksChanged(); };
/* Перенос ПНС/ВСП к другому блоку: номер блока на этом листе; пусто — вернуть автоматическую привязку */
async function moveChip(pg, k) {
  const P = S.pages[pg], o = P.occ[k], start = P.numStart || 1;
  const cur = P.seq.findIndex(b => b.pns.includes(k) || b.vsp.includes(k) || b.npk.includes(k));
  const v = await promptUser(`Перенести ${o.raw} к блоку № (на этом листе ${start}…${P.seq.length + start - 1}).\nОставьте пустым, чтобы вернуть автоматическую привязку.`, cur >= 0 ? String(cur + start) : '');
  if (v === null) return;
  snapOrder([P]);
  P.attach ||= {};
  if (v === '') delete P.attach[k];
  else {
    const n = parseInt(v, 10) - start;
    if (!(n >= 0 && n < P.seq.length)) { tellUser(`Нет блока № ${v} на этом листе.`); orderHistory.pop(); return; }
    P.attach[k] = P.seq[n].k;
  }
  recompute();
  saveOrderState();
  orderToast(v === '' ? `${o.raw}: автоматическая привязка` : `${o.raw} → блок № ${v}`);
}
/* «Применить ко всем этажам»: порядок блоков и привязка ПНС/ВСП переносятся на остальные листы с блоками.
   Блоки сопоставляются по месту на листе (планы этажей вычерчены в одной сетке осей). */
async function applyToAllFloors(pg) {
  const A = S.pages[pg];
  const targets = S.pages.filter(B => B !== A && B.isPlan && B.ptype === A.ptype && B.seq && B.seq.length); // этажи того же типа листа (кладочные планы)
  if (!targets.length) { tellUser('Других листов с блоками нет.'); return; }
  const tol = 0.015 * Math.max(A.W || 1190, A.H || 842);
  const rankA = new Map(A.seq.map((b, i) => [b.k, i]));
  const match = (fromP, fromKs, toP, toKs) => { // ближайшая пара по месту, без повторов
    const pairs = [];
    for (const a of fromKs) { const [ax, ay] = oc(fromP.occ[a]); for (const b of toKs) { const [bx, by] = oc(toP.occ[b]); const d = Math.hypot(ax - bx, ay - by); if (d <= tol) pairs.push([d, a, b]); } }
    pairs.sort((x, y) => x[0] - y[0]);
    const m = new Map(), used = new Set();
    for (const [, a, b] of pairs) if (!m.has(a) && !used.has(b)) { m.set(a, b); used.add(b); }
    return m; // a (лист A) → b (лист B)
  };
  const plan = targets.map(B => {
    const mBlocks = match(A, A.seq.map(b => b.k), B, B.seq.map(b => b.k));
    const inv = new Map([...mBlocks].map(([a, b]) => [b, a]));
    const matched = B.seq.filter(b => inv.has(b.k)).sort((x, y) => rankA.get(inv.get(x.k)) - rankA.get(inv.get(y.k))).map(b => b.k);
    const rest = B.seq.filter(b => !inv.has(b.k)).map(b => b.k);
    const att = {};
    if (hasAttach(A)) {
      const chipsA = Object.keys(A.attach).map(Number), chipsB = B.occ.map((o, i) => i).filter(i => ['pns', 'vsp', 'npk'].includes(B.occ[i].fam));
      const mChips = match(A, chipsA, B, chipsB);
      for (const [ca, cb] of mChips) { const bb = mBlocks.get(A.attach[ca]); if (bb !== undefined && B.occ[cb].fam === A.occ[ca].fam) att[cb] = bb; }
    }
    return {B, order: matched.concat(rest), n: matched.length, total: B.seq.length, att, skip: matched.length < B.seq.length / 2};
  });
  const lines = plan.map(p => `• ${pageLabel(p.B.idx)}: ${p.skip ? `пропущен — совпало только ${p.n} из ${p.total} (другая планировка)` : `совпало ${p.n} из ${p.total}${p.total - p.n ? ` (${p.total - p.n} без пары — в конце, по исходному порядку)` : ''}`}`);
  const use = plan.filter(p => !p.skip);
  if (!use.length) { tellUser(`Подходящих этажей нет:\n${lines.join('\n')}`); return; }
  if (!await askUser(`Применить порядок блоков листа ${pageLabel(A.idx)}${hasAttach(A) ? ' и перенос ПНС/ВСП' : ''} ко всем этажам?\nБлоки сопоставляются по месту на листе.\n\n${lines.slice(0, 15).join('\n')}${lines.length > 15 ? `\n… и ещё ${lines.length - 15}` : ''}\n\nОтменить можно кнопкой «↶ Отменить».`)) return;
  snapOrder(use.map(p => p.B));
  for (const p of use) {
    if (A.manualOrder) p.B.manualOrder = p.order;
    if (Object.keys(p.att).length) p.B.attach = {...(p.B.attach || {}), ...p.att};
  }
  lastMoved = null;
  recompute();
  saveOrderState();
  orderToast(`Порядок применён к ${use.length} ${plural(use.length, 'листу', 'листам', 'листам')}`);
}
/* История ручных перестановок: каждая запись — снимок порядка затронутых листов до изменения */
const orderHistory = [];
const plural = (n, a, b, c) => { const m = n % 100, d = n % 10; return m > 10 && m < 20 ? c : d === 1 ? a : d >= 2 && d <= 4 ? b : c; };
function snapOrder(pages) { orderHistory.push(pages.map(P => ({pg: P.idx, prev: P.manualOrder ? [...P.manualOrder] : null, att: P.attach ? {...P.attach} : null}))); if (orderHistory.length > 200) orderHistory.shift(); }
function undoOrder() {
  const snap = orderHistory.pop();
  if (!snap) return;
  for (const {pg, prev, att} of snap) { if (prev) S.pages[pg].manualOrder = prev; else delete S.pages[pg].manualOrder; if (att) S.pages[pg].attach = att; else delete S.pages[pg].attach; }
  lastMoved = null;
  recompute();
  saveOrderState();
  orderToast(snap.length > 1 ? 'Возвращён порядок, который был до сброса' : 'Последняя перестановка отменена');
}
async function resetAllOrder() {
  const pages = S.pages.filter(P => P.manualOrder || hasAttach(P));
  if (!pages.length) return;
  if (!await askUser(`Вернуть исходный порядок блоков (от левого верхнего угла) на ${pages.length} ${plural(pages.length, 'листе', 'листах', 'листах')}?\nЭто действие можно отменить кнопкой «↶ Отменить».`)) return;
  snapOrder(pages);
  pages.forEach(P => { delete P.manualOrder; delete P.attach; });
  lastMoved = null;
  recompute();
  saveOrderState();
  orderToast('Исходный порядок восстановлен');
}
function orderToast(text) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = text;
  t.classList.remove('on'); void t.offsetWidth; t.classList.add('on');
  clearTimeout(orderToast.tm); orderToast.tm = setTimeout(() => t.classList.remove('on'), 2200);
}
function moveBlock(pg, k, to) {
  const P = S.pages[pg];
  const order = P.seq.map(b => b.k);
  const from = order.indexOf(k);
  if (from < 0) return;
  to = Math.max(0, Math.min(order.length - 1, to));
  if (to === from) { renderOrder(); return; }
  order.splice(from, 1);
  order.splice(to, 0, k);
  snapOrder([P]);
  P.manualOrder = order;
  lastMoved = {pg, k};
  recompute();
  saveOrderState();
  const row = document.querySelector(`#tab-order tr.moved`);
  if (row) { row.scrollIntoView({block: 'nearest'}); const i = row.querySelector('.ord-in'); if (i) i.focus(); }
}
$('#tab-order').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.fld) { S.settings[t.dataset.fld] = t.value.trim(); saveFields(); onFieldChange(t); return; }
  if (t.classList.contains('ord-start')) {
    const v = parseInt(t.value, 10), P = S.pages[+t.dataset.start];
    P.numStart = v > 0 ? v : 1;
    recompute();
    if (typeof marksChanged === 'function') marksChanged();
    return;
  }
  if (!t.classList.contains('ord-in')) return;
  const v = parseInt(t.value, 10), start = S.pages[+t.dataset.pg].numStart || 1;
  if (!(v >= start)) { renderOrder(); return; }
  moveBlock(+t.dataset.pg, +t.dataset.k, v - start);
});
document.addEventListener('keydown', e => {
  if (curTab !== 'order' || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' && e.key.toLowerCase() !== 'я' || e.shiftKey) return;
  if (e.target.matches && e.target.matches('input[type=text],input:not([type]),textarea')) return;
  if (orderHistory.length) { e.preventDefault(); undoOrder(); }
});
$('#tab-order').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList.contains('ord-in')) { e.preventDefault(); e.target.blur(); }
});
$('#tab-order').addEventListener('click', e => {
  const ch = e.target.closest('.ch-mv');
  if (ch) { moveChip(+ch.dataset.pg, +ch.dataset.chip); return; }
  const b = e.target.closest('button');
  if (!b) return;
  if (b.classList.contains('ord-btn')) {
    const P = S.pages[+b.dataset.pg], k = +b.dataset.k;
    const cur = P.seq.findIndex(x => x.k === k);
    moveBlock(+b.dataset.pg, k, cur + +b.dataset.step);
  }
  if (b.dataset.reset !== undefined) { const P = S.pages[+b.dataset.reset]; snapOrder([P]); delete P.manualOrder; delete P.attach; lastMoved = null; recompute(); saveOrderState(); orderToast(`Исходный порядок листа ${pageLabel(P.idx)} восстановлен`); }
  if (b.dataset.apply !== undefined) applyToAllFloors(+b.dataset.apply);
  if (b.dataset.undo !== undefined) undoOrder();
  if (b.dataset.resetAll !== undefined) resetAllOrder();
});

const SHX_HELP = `<div style="text-align:left;max-width:900px;margin:0 auto;line-height:1.55"><b>Спецификации не найдены.</b> Чаще всего это значит, что текст таблиц в PDF сохранён линиями, а не текстом (шрифты SHX в AutoCAD), — тогда его нельзя прочитать.
  <br>Как проверить: откройте PDF в любой программе просмотра и поищите слово «Наименование» (Ctrl+F). Если не находится — текст выведен линиями.
  <br>Как исправить (делает проектировщик, в исходном DWG):
  <br>• в текстовых стилях заменить шрифты SHX на TrueType (например, GOST type A, ISOCPEUR) и заново вывести PDF;
  <br>• либо вывести PDF без преобразования текста в кривые (не «растрировать/упрощать» при объединении листов в один PDF).
  <br>Если слово «Наименование» в PDF находится, а таблица всё равно не читается — пришлите лист со спецификацией разработчику инструмента.</div>`;

/* --- Спецификации --- */
let specFilter = '';
function groupSelect(attr, val, withAuto) {
  return `<select ${attr}>${withAuto ? `<option value="">авто</option>` : ''}${GROUPS.map(g => `<option value="${g.id}" ${g.id === val ? 'selected' : ''}>${g.name}</option>`).join('')}</select>`;
}
function renderSpecs() {
  const el = $('#tab-specs');
  if (needAlbum(el)) return;
  const f = normTxt(specFilter);
  const rows = S.rows.filter(r => !f || normTxt([r.mark, r.name, r.desig, r.pos, r.specTitle, G[rowGroup(r)].name].join(' ')).includes(f));
  let h = `<div class="toolbar"><input id="specFilter" placeholder="Поиск по марке, наименованию…" value="${esc(specFilter)}" style="width:300px">
    <button class="btn" id="addRow">+ Добавить строку</button>
    <span class="muted small">Ячейки можно править — так исправляются ошибки распознавания. Правки попадут в Excel и на лист «Сверка».</span></div>
    <table class="grid"><thead><tr><th>Лист</th><th>Спецификация / раздел</th><th>Поз.</th><th>Марка</th><th>Обозначение</th><th>Наименование</th><th class="num">Кол.</th><th class="num">Масса ед., кг</th><th>Примечание</th><th>Группа</th><th title="Исключить строку">Искл.</th></tr></thead><tbody>`;
  let lastSec = null;
  for (const r of rows) {
    const sec = `${r.page ?? ''}|${r.specTitle}|${r.section}`;
    if (sec !== lastSec) { h += `<tr class="section"><td colspan="11">${esc(r.page === null ? 'Добавлено вручную' : pageLabel(r.page))} · ${esc(r.specTitle)}${r.section ? ' · ' + esc(r.section) : ''}</td></tr>`; lastSec = sec; }
    const ed = fld => r.edits.some(e => e.fkey === fld) ? 'edited' : '';
    h += `<tr class="${r.excluded ? 'excl' : ''}" data-row="${r.id}">
      <td class="mono">${r.page === null ? '—' : `<span class="link" data-open="${r.page}" data-hl="${esc(r.key)}">${esc(pageLabel(r.page))}</span>`}</td>
      <td class="small muted">${esc(r.section || r.specTitle)}${r.dupOf !== undefined ? `<br><span class="badge b-parse">повтор спецификации ${esc(pageLabel(r.dupOf))}</span>` : ''}</td>
      <td style="width:50px"><input data-f="pos" class="${ed('pos')}" value="${esc(r.pos)}"></td>
      <td style="width:95px"><input data-f="mark" class="mono ${ed('mark')}" value="${esc(r.mark)}"></td>
      <td style="width:140px"><input data-f="desig" class="${ed('desig')}" value="${esc(r.desig)}"></td>
      <td><input data-f="name" class="${ed('name')}" value="${esc(r.name)}"></td>
      <td style="width:60px"><input data-f="qty" class="n ${ed('qty')} ${r.qty === null ? 'edited' : ''}" value="${r.qty === null ? esc(r.qtyRaw || '') : r.qty}"></td>
      <td style="width:90px"><input data-f="mass" class="n ${ed('mass')}" value="${r.mass === null ? esc(r.massRaw || '') : r.mass}"></td>
      <td style="width:110px"><input data-f="note" class="${ed('note')}" value="${esc(r.note)}"></td>
      <td>${groupSelect('data-f="group"', r.groupOv || '', true).replace('<option value="">авто</option>', `<option value="">авто: ${G[r.groupAuto || 'other'].name}</option>`)}</td>
      <td><input type="checkbox" data-f="excluded" ${r.excluded ? 'checked' : ''}></td></tr>`;
  }
  if (!rows.length) h += `<tr><td colspan="11" class="empty">${S.rows.length ? 'Ничего не найдено' : SHX_HELP}</td></tr>`;
  el.innerHTML = h + '</tbody></table>';
}
const FIELD_NAMES = {pos: 'Поз.', mark: 'Марка', desig: 'Обозначение', name: 'Наименование', qty: 'Кол.', mass: 'Масса ед.', note: 'Примечание'};
$('#tab-specs').addEventListener('change', e => {
  const t = e.target, tr = t.closest('tr[data-row]');
  if (!tr) return;
  const r = S.rows.find(x => x.id === tr.dataset.row);
  const f = t.dataset.f;
  if (f === 'excluded') { r.excluded = t.checked; tr.classList.toggle('excl', t.checked); }
  else if (f === 'group') { r.groupOv = t.value || null; }
  else {
    const from = (f === 'qty' || f === 'mass') ? r[f] : r[f];
    let to = t.value.trim();
    if (f === 'qty' || f === 'mass') { r[f + 'Raw'] = to; to = parseNum(to); }
    if (f === 'mark') { r.key = normMark(to); const fm = findMarks(to, stopSet())[0]; if (fm) r.key = fm.key; }
    r[f] = to;
    const ex = r.edits.find(x => x.fkey === f);
    if (ex) ex.to = to; else r.edits.push({fkey: f, field: FIELD_NAMES[f], from, to});
    t.classList.add('edited');
    if (f === 'name' && !r.groupOv) r.groupAuto = autoGroup(r);
  }
  const keep = curTab; curTab = '__none';
  recompute(); curTab = keep; // не перерисовываем таблицу, чтобы не терять фокус
});
$('#tab-specs').addEventListener('input', e => {
  if (e.target.id === 'specFilter') { specFilter = e.target.value; const pos = e.target.selectionStart; renderSpecs(); const i = $('#specFilter'); i.focus(); i.setSelectionRange(pos, pos); }
});
$('#tab-specs').addEventListener('click', e => {
  if (e.target.id === 'addRow') {
    const r = {id: 'r' + (S.nextRowId++), page: null, specTitle: 'Добавлено вручную', section: '', pos: '', mark: '', key: '', desig: '', name: '', qtyRaw: '', qty: 0, massRaw: '', mass: null, note: '', excluded: false, added: true, edits: [{fkey: '_new', field: 'Строка', from: '', to: 'добавлена вручную'}], groupAuto: 'other'};
    S.rows.push(r); specFilter = ''; recompute();
  }
});

/* --- Сверка --- */
let discFilter = {status: 'open', type: ''};
function decided(d) { return !!(S.decisions[d.id] && S.decisions[d.id].choice); }
function planText(d) {
  if (!d.planBy || !d.planBy.length) return '0';
  return `${fmtN(d.planQty)} = ` + d.planBy.map(x => `<span class="link" data-open="${x.page}" data-hl="${esc(d.key)}">${esc(pageLabel(x.page))}</span>: ${x.n}${x.mult !== 1 ? ' × ' + fmtN(x.mult) : ''}`).join(' + ');
}
function specText(d) {
  if (!d.specRows || !d.specRows.length) return '0';
  const rs = d.specRows.map(id => S.rows.find(r => r.id === id)).filter(Boolean);
  return `${fmtN(d.specQty)}` + (rs.length ? ' — ' + rs.map(r => `<span class="link" data-open="${r.page}" data-hl="${esc(d.key)}">${esc(pageLabel(r.page))}</span>${r.pos ? ' поз. ' + esc(r.pos) : ''}: ${fmtN(r.qty)}`).join('; ') : '');
}
/* Табличное отображение количеств: подпись | число | откуда */
function specParts(d) {
  if (!d.specRows || !d.specRows.length) return ['0', ''];
  const rs = d.specRows.map(id => S.rows.find(r => r.id === id)).filter(Boolean);
  return [fmtN(d.specQty), rs.map(r => `<span class="link" data-open="${r.page}" data-hl="${esc(d.key)}">${esc(pageLabel(r.page))}</span>${r.pos ? ' поз. ' + esc(r.pos) : ''}: ${fmtN(r.qty)}`).join('; ')];
}
function planParts(d) {
  if (!d.planBy || !d.planBy.length) return ['0', ''];
  return [fmtN(d.planQty), d.planBy.map(x => `<span class="link" data-open="${x.page}" data-hl="${esc(d.key)}">${esc(pageLabel(x.page))}</span>: ${x.n}${x.mult !== 1 ? ' × ' + fmtN(x.mult) : ''}`).join(' + ')];
}
function factRows(rows, diff) {
  return `<table class="ft"><tbody>${rows.map(([k, n, dt, cls]) => `<tr><td class="k">${k}</td><td class="n ${diff ? 'diff' : ''} ${cls || ''}">${n}</td><td class="dt">${dt || ''}</td></tr>`).join('')}</tbody></table>`;
}
function discCard(d, i) {
  const dec = S.decisions[d.id] || {};
  const nm = `d${i}`;
  // сегментированные кнопки: внутри по-прежнему радиокнопки (логика выбора не меняется)
  const radio = (val, label) => `<label class="seg"><input type="radio" name="${nm}" data-d="${esc(d.id)}" data-c="${val}" ${dec.choice === val ? 'checked' : ''}><span>${label}</span></label>`;
  const segs = html => `<div class="segs" role="radiogroup">${html}</div>`;
  let facts = '', opts = '';
  const groupName = G[d.group] ? G[d.group].name : '';
  if (d.type === 'qty') {
    const [sn, sd] = specParts(d), [pn, pd] = planParts(d);
    const delta = d.planQty - d.specQty;
    facts = factRows([['По спецификации', sn, sd], ['По планам', pn, pd + `<span class="delta">${delta > 0 ? '+' : ''}${fmtN(delta)}</span>`]], true);
    opts = segs(radio('spec', `Верно по спецификации (${fmtN(d.specQty)})`) + radio('plan', `Верно по планам (${fmtN(d.planQty)})`) + radio('manual', 'Другое')) +
      `<input type="number" class="w60 fld" placeholder="кол-во" data-d="${esc(d.id)}" data-v="value" value="${esc(dec.value ?? '')}">`;
  } else if (d.type === 'nospec') {
    const [pn, pd] = planParts(d);
    facts = factRows([['На планах', pn, pd], ['В спецификациях', '—', 'не найдена', 'none']]);
    opts = segs(radio('add', 'Добавить в спецификацию') + radio('ignore', 'Не элемент / ошибка чтения — не добавлять'));
    opts += `<div class="addf ${dec.choice === 'add' ? 'on' : ''}" style="flex-basis:100%">
      <input type="text" class="w220" placeholder="Наименование" data-d="${esc(d.id)}" data-v="name" value="${esc(dec.name ?? '')}">
      <input type="text" class="w220" placeholder="Обозначение" data-d="${esc(d.id)}" data-v="desig" value="${esc(dec.desig ?? '')}">
      <label class="small">Кол. <input type="number" class="w60" data-d="${esc(d.id)}" data-v="qty" value="${esc(dec.qty ?? d.planQty)}"></label>
      <label class="small">Масса ед., кг <input type="text" class="w60" data-d="${esc(d.id)}" data-v="mass" value="${esc(dec.mass ?? '')}"></label>
      ${groupSelect(`data-d="${esc(d.id)}" data-v="group"`, dec.group || d.group, false)}</div>`;
  } else if (d.type === 'noplan') {
    const [sn, sd] = specParts(d);
    facts = factRows([['По спецификации', sn, sd], ['На планах', '—', 'не найдена' + (d.scope !== 'all' ? ' на этом листе' : ''), 'none']]);
    opts = segs(radio('keep', 'Оставить в спецификации') + radio('remove', 'Исключить из спецификации'));
  } else if (d.type === 'attr') {
    facts = `<div class="k">${esc(d.fieldName)}</div><div>${d.variants.map(v => `«${esc(d.field === 'mass' ? fmtN(v.value) : v.value)}» — ${v.pages.map(p => `<span class="link" data-open="${p}" data-hl="${esc(d.key)}">${esc(pageLabel(p))}</span>`).join(', ')}`).join('<br>')}</div>`;
    opts = segs(d.variants.map((v, k) => radio('v' + k, `Принять «${esc(d.field === 'mass' ? fmtN(v.value) : v.value)}»`)).join('') + radio('keep', 'Оставить как есть'));
  } else if (d.type === 'spell') {
    facts = `<div class="k">Варианты</div><div>${d.variants.map(v => `<span class="mono">«${esc(v.value)}»</span> — ${esc(v.where.join(', '))}`).join('<br>')}</div>`;
    opts = segs(d.variants.map((v, k) => radio('v' + k, `В выгрузке писать <span class="mono">${esc(v.value)}</span>`)).join('') + radio('ack', 'Принято к сведению'));
  } else if (d.type === 'parse') {
    facts = `<div class="k">Строка</div><div>${esc(d.text)} — <span class="link" data-open="${d.pages[0]}">${esc(pageLabel(d.pages[0]))}</span></div>`;
    opts = segs(radio('value', 'Указать количество') + radio('remove', 'Исключить строку')) + `<input type="number" class="w60 fld" placeholder="кол-во" data-d="${esc(d.id)}" data-v="value" value="${esc(dec.value ?? '')}">`;
  }
  return `<div class="disc ${decided(d) ? 'resolved' : ''}">
    <div class="hd"><span class="badge b-${d.type}">${TYPE_NAMES[d.type]}</span><span class="mk">${esc(d.mark || d.key)}</span>
      <span class="grp">${esc(groupName)}${d.scope && d.scope !== 'all' && d.type !== 'parse' ? ' · ' + esc(scopeLabel(d.scope)) : ''}</span>
      ${decided(d) ? '<span class="badge b-ok">решено</span>' : ''}</div>
    <div class="facts">${facts}</div>
    <div class="opts">${opts}<input type="text" class="w220 fld cmt" placeholder="Комментарий" data-d="${esc(d.id)}" data-v="comment" value="${esc(dec.comment ?? '')}"></div>
    ${!decided(d) && defaultChoice(d) ? `<div class="hint">Если не выбрать — в выгрузку пойдёт по кладочному плану</div>` : ''}</div>`;
}
function renderDisc() {
  const el = $('#tab-disc');
  if (needAlbum(el)) return;
  const by = {};
  S.disc.forEach(d => { by[d.type] = (by[d.type] || 0) + 1; });
  const open = S.disc.filter(d => !decided(d)).length;
  const marks = new Set(S.rows.filter(r => !r.excluded && r.key).map(r => r.key)).size;
  let h = `<div class="stats"><div class="stat"><div class="v">${marks}</div><div class="l">марок в спецификациях</div></div>
    <div class="stat"><div class="v">${S.pages.filter(p => p.isPlan).length}</div><div class="l">листов-планов</div></div>
    <div class="stat"><div class="v">${S.disc.length}</div><div class="l">расхождений</div></div>
    <div class="stat"><div class="v" style="color:${open ? 'var(--bad)' : 'var(--ok)'}">${open}</div><div class="l">без решения</div></div>
    ${Object.keys(TYPE_NAMES).filter(t => by[t]).map(t => `<div class="stat"><div class="v">${by[t]}</div><div class="l">${TYPE_NAMES[t]}</div></div>`).join('')}</div>
  <div class="toolbar">
    <select id="fStatus"><option value="open" ${discFilter.status === 'open' ? 'selected' : ''}>Без решения</option><option value="done" ${discFilter.status === 'done' ? 'selected' : ''}>Решённые</option><option value="" ${discFilter.status === '' ? 'selected' : ''}>Все</option></select>
    <select id="fType"><option value="">Все типы</option>${Object.entries(TYPE_NAMES).map(([k, v]) => `<option value="${k}" ${discFilter.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <span class="spacer" style="flex:1"></span>
    <button class="btn" data-bulk="spec">Все «количество» без решения → по спецификации</button>
    <button class="btn" data-bulk="plan">→ по планам</button>
  </div>`;
  const list = S.disc.map((d, i) => [d, i]).filter(([d]) => (!discFilter.type || d.type === discFilter.type) && (discFilter.status === '' || (discFilter.status === 'open') !== decided(d)));
  if (!S.disc.length) h += `<div class="card empty">Расхождений не найдено. ${S.pages.some(p => p.isPlan) ? '' : 'Внимание: ни один лист не отмечен как план — проверьте вкладку «Листы».'}</div>`;
  else if (!list.length) h += `<div class="card empty">${discFilter.status === 'open' ? 'Все расхождения решены — можно выгружать в Excel.' : 'Нет расхождений с таким фильтром.'}</div>`;
  h += list.map(([d, i]) => discCard(d, i)).join('');
  el.innerHTML = h;
}
function setDecision(id, patch) {
  const dec = (S.decisions[id] ||= {});
  Object.assign(dec, patch);
  const d = S.disc.find(x => x.id === id);
  // решения, влияющие на состав строк, требуют пересчёта
  if (d && ['parse', 'attr', 'spell'].includes(d.type) && ('choice' in patch || 'value' in patch)) { recompute(); return; }
  updateCounts();
}
$('#tab-disc').addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'fStatus') { discFilter.status = t.value; renderDisc(); return; }
  if (t.id === 'fType') { discFilter.type = t.value; renderDisc(); return; }
  const id = t.dataset.d;
  if (!id) return;
  if (t.dataset.c) {
    setDecision(id, {choice: t.dataset.c});
    const card = t.closest('.disc');
    card.classList.add('resolved');
    const af = card.querySelector('.addf'); if (af) af.classList.toggle('on', t.dataset.c === 'add');
    if (!card.querySelector('.badge.b-ok')) card.querySelector('.hd').insertAdjacentHTML('beforeend', '<span class="badge b-ok">решено</span>');
  } else if (t.dataset.v) {
    const patch = {[t.dataset.v]: t.value};
    if ((t.dataset.v === 'value') && t.value !== '') { patch.choice = S.disc.find(x => x.id === id).type === 'parse' ? 'value' : 'manual'; const rb = t.closest('.opts').querySelector(`input[data-c="${patch.choice}"]`); if (rb) rb.checked = true; t.closest('.disc').classList.add('resolved'); }
    setDecision(id, patch);
  }
});
$('#tab-disc').addEventListener('click', e => {
  const b = e.target.closest('[data-bulk]');
  if (!b) return;
  let n = 0;
  for (const d of S.disc) if (d.type === 'qty' && !decided(d)) { (S.decisions[d.id] ||= {}).choice = b.dataset.bulk; n++; }
  updateCounts(); renderDisc();
});

/* --- Сводная --- */
function summaryData() {
  const {rows} = correctedRows();
  const orig = {};
  S.rows.filter(r => !r.excluded).forEach(r => { const k = r.key || 'н:' + normTxt(r.name); orig[k] = (orig[k] || 0) + (r.qty || 0); });
  const map = new Map();
  for (const r of rows) {
    const k = r.key || 'н:' + normTxt(r.name);
    let e = map.get(k);
    if (!e) { e = {k, key: r.key, mark: r.mark, name: r.name, desig: r.desig, mass: r.mass, qty: 0, group: r.key ? keyGroup(r.key, rows) : rowGroup(r), pages: new Set(), changed: false}; map.set(k, e); }
    e.qty += r.qty || 0;
    if (r.page !== null) e.pages.add(r.page);
    if (r.changes.length) e.changed = true;
    if (e.mass === null && r.mass !== null) e.mass = r.mass;
  }
  const ignored = new Set(S.disc.filter(d => d.type === 'nospec' && (S.decisions[d.id] || {}).choice === 'ignore').map(d => d.key));
  for (const key in (S.planQty || {})) {
    if (map.has(key) || ignored.has(key)) continue;
    const info = (S.planInfo || {})[key] || {};
    map.set(key, {k: key, key, mark: info.raw || key, name: FAM_NAMES[famOf(key)] || '', desig: '', mass: null, qty: S.planQty[key],
      group: keyGroup(key, rows), pages: new Set(info.pages || []), changed: false, planOnly: true});
  }
  const open = new Set(S.disc.filter(d => !decided(d)).map(d => d.key));
  const done = new Set(S.disc.filter(d => decided(d)).map(d => d.key));
  const out = [...map.values()].map(e => ({...e, origQty: orig[e.k] || 0, planQty: e.key && S.planQty ? (S.planQty[e.key] ?? null) : null,
    status: open.has(e.key) && e.key ? 'не решено' : e.planOnly ? 'только на плане' : e.changed ? 'исправлено' : done.has(e.key) && e.key ? 'решено' : 'совпадает'}));
  const pf = e => {
    const f = e.key ? famOf(e.key) : null;
    const tier = f === 'pns' ? 1 : f === 'vsp' ? 2 : 0; // в блоках: сначала блоки, затем ПНС, затем ВСП
    const v = e.key && S.planFirst && e.key in S.planFirst ? S.planFirst[e.key] : 1e9;
    return [tier, v];
  };
  out.sort((a, b) => GROUPS.findIndex(g => g.id === a.group) - GROUPS.findIndex(g => g.id === b.group) || pf(a)[0] - pf(b)[0] || pf(a)[1] - pf(b)[1] ||
    String(a.mark || a.name).localeCompare(String(b.mark || b.name), 'ru', {numeric: true}));
  return out;
}
function renderSummary() {
  const el = $('#tab-summary');
  if (needAlbum(el)) return;
  const C = compareData();
  const nBad = C.blocks.reduce((a, g) => a + g.rows.filter(p => p.res !== 'совпадает').length, 0) + C.others.filter(o => o.res !== 'совпадает').length;
  let h = `<div class="card small">Совпадает ли маркировка на кладочных планах с маркировкой в спецификациях. Объёмные блоки сверяются по этажам и позициям (спецификация этажа ↔ кладочный план этого этажа), прочие изделия — по альбому целиком. Сравнение идёт с исходными спецификациями, как они написаны. Несовпадений: <b>${nBad}</b>.
    <label style="margin-left:12px"><input type="checkbox" id="sumBad" ${S.sumBad ? 'checked' : ''}> показывать только несовпадения</label></div>
    <table class="grid"><thead><tr><th class="num">№</th><th>Этаж</th><th>Расположение</th><th>Наименование на кладочном плане</th><th>Наименование в спецификации</th><th>Результат</th><th>Лист плана</th><th>Лист спецификации</th></tr></thead><tbody>`;
  let k = 0;
  const badge = r => `<span class="badge ${r === 'совпадает' ? 'b-ok' : 'b-qty'}">${r}</span>`;
  for (const g of C.blocks) for (const p of g.rows) {
    k++;
    if (S.sumBad && p.res === 'совпадает') continue;
    h += `<tr><td class="num">${k}</td><td>${esc(g.floors.map(fmtFloor).join(', '))}</td><td class="num">${p.pos ? String(p.pos).padStart(2, '0') : ''}</td>
      <td class="mono">${esc(p.name || '')}</td><td class="mono">${esc(p.sp ? p.sp.name : '')}</td><td>${badge(p.res)}</td>
      <td>${p.page !== null && p.page !== undefined ? `<span class="link" data-open="${p.page}" data-hl="${esc(p.key)}">${esc(pageLabel(p.page))}</span>` : ''}</td>
      <td>${p.sp ? `<span class="link" data-open="${p.sp.page}" data-hl="${esc(p.sp.key)}">${esc(pageLabel(p.sp.page))}</span>` : ''}</td></tr>`;
  }
  if (!k) h += `<tr><td colspan="8" class="empty">Объёмных блоков на кладочных планах не найдено</td></tr>`;
  h += '</tbody></table>';
  if (C.others.length) {
    h += `<h3 style="margin:20px 0 6px;font-size:15px">Прочие изделия — по альбому целиком</h3><table class="grid" style="max-width:1000px"><thead><tr><th class="num">№</th><th>Наименование на плане</th><th>Наименование в спецификации</th><th class="num">На планах, шт</th><th class="num">В спецификациях, шт</th><th>Результат</th></tr></thead><tbody>`;
    C.others.forEach((o, i) => { if (!(S.sumBad && o.res === 'совпадает')) h += `<tr><td class="num">${i + 1}</td><td class="mono">${esc(o.plan || '')}</td><td class="mono">${esc(o.spec || '')}</td><td class="num">${fmtN(o.planQty)}</td><td class="num">${fmtN(o.specQty)}</td><td>${badge(o.res)}</td></tr>`; });
    h += '</tbody></table>';
  }
  el.innerHTML = h;
}
$('#tab-summary').addEventListener('change', e => {
  if (e.target.id === 'sumBad') { S.sumBad = e.target.checked; renderSummary(); return; }
  const k = e.target.dataset.key;
  if (k) { S.groupOv[k] = e.target.value; S.rows.forEach(r => { if (r.key === k) r.groupOv = null; }); recompute(); }
});

/* --- Настройки --- */
function renderSettings() {
  const st = S.settings;
  $('#tab-settings').innerHTML = `<div class="card settings">
    <h3 style="margin-top:0">Как сопоставлять</h3>
    <label><input type="radio" name="mode" value="album" ${st.mode === 'album' ? 'checked' : ''}> По альбому целиком: все планы (с множителями) против всех спецификаций</label>
    <label><input type="radio" name="mode" value="sheet" ${st.mode === 'sheet' ? 'checked' : ''}> По листам: если план и спецификация на одном листе — сверять их между собой, остальное — по альбому</label>
    <h3>Порядок блоков на плане</h3>
    <label><input type="radio" name="order" value="snake" ${st.order !== 'rows' ? 'checked' : ''}> От левого верхнего угла по часовой стрелке: верхний ряд слева направо, следующий справа налево</label>
    <label><input type="radio" name="order" value="rows" ${st.order === 'rows' ? 'checked' : ''}> Каждый ряд слева направо, ряды сверху вниз</label>
    <h3>С каких листов считать изделия</h3>
    <p class="small muted">Одни и те же изделия подписаны на листах разных типов (блоки — на кладочных и монтажных планах, плиты — на кладочных, монтажных и схемах). Чтобы не задваивать, каждое изделие считается только с листов одного типа.</p>
    <div class="grp">${Object.entries(FAM_NAMES).map(([f, n]) => `<label style="justify-content:space-between">${f === 'block' ? 'Объёмные блоки' : n} <select data-src="${f}">${[['kl', 'кладочные планы'], ['mont', 'монтажные планы'], ['scheme', 'схемы расположения'], ['auto', 'авто (старший тип)']].map(([v, l]) => `<option value="${v}" ${(st.src[f] || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`).join('')}</div>
    <p class="small muted">Выбор делается для каждого этажа отдельно: на каждый этаж — один лист. «Авто»: плиты — схема расположения плит, иначе кладочный план этажа, иначе монтажный; парапеты и вентблоки — схема, иначе монтажный план; блоки, ПНС, ВСП и перегородки — кладочный план. Если на выбранном типе листа для этажа изделий нет — по «авто». Тип и этажи каждого листа можно поменять на вкладке «Листы»; отдельную марку — щелчком по рамке на листе.</p>
    <h3>Какие группы сверять с планами по количеству</h3>
    <div class="grp">${GROUPS.map(g => `<label><input type="checkbox" data-chk="${g.id}" ${st.check[g.id] ? 'checked' : ''}> ${g.name}</label>`).join('')}</div>
    <p class="small muted">Металлоизделия обычно не маркируются на схемах расположения, поэтому по умолчанию не сверяются по количеству (но попадают в выгрузку).</p>
    <h3>Марки на планах</h3>
    <p class="small muted">На планах считаются марки с теми же буквенными префиксами, что встречаются в спецификациях. Здесь можно добавить префиксы, которых нет в спецификациях (чтобы найти «лишние» марки на планах):</p>
    <input type="text" id="setExtra" value="${esc(st.extra)}" placeholder="например: ОБ, ПП, ВБ">
    <p class="small muted">Не считать марками (буквенные префиксы через запятую — классы бетона, арматуры, шифры документов):</p>
    <input type="text" id="setStop" value="${esc(st.stop)}">
    <p class="small muted">Изменение списка «не считать марками» применяется при следующей загрузке PDF.</p>
  </div>`;
}
$('#tab-settings').addEventListener('change', e => {
  const t = e.target, st = S.settings;
  if (t.name === 'mode') st.mode = t.value;
  if (t.name === 'order') st.order = t.value;
  if (t.dataset.src) st.src[t.dataset.src] = t.value;
  if (t.dataset.chk) st.check[t.dataset.chk] = t.checked;
  if (t.id === 'setExtra') st.extra = t.value;
  if (t.id === 'setStop') st.stop = t.value;
  if (S.pages.length) recompute();
});

/* --- Справка --- */
function renderHelp() {
  $('#tab-help').innerHTML = `<div class="card">
  <h3 style="margin-top:0">Порядок работы</h3>
  <ol>
    <li><b>Откройте PDF альбома КЖ2</b> (кнопка вверху или перетаскиванием). Всё считается в браузере, без интернета.</li>
    <li><b>Листы.</b> Проверьте, какие листы отмечены как планы, и множители для типовых этажей. Кнопка «открыть» показывает лист с найденными марками: щелчок по рамке исключает марку из подсчёта (например, если она попала из примечаний).</li>
    <li><b>Порядок блоков.</b> Блоки (марки с BU, BC, BT, BK, PMK, OBC, TK) нумеруются от левого верхнего угла по часовой стрелке; к каждому блоку привязана его комплектация — ПНС (PNU, PNC) и ВСП (PVT-01A, 01B, 02A, 02B, 21A, 21B). Прочие PVT (например, PVT-10.5A) — перегородки МОП. Номер блока можно поменять вручную.</li>
    <li><b>Спецификации.</b> Проверьте, как прочитались таблицы; ошибки распознавания поправьте прямо в ячейках.</li>
    <li><b>Сверка.</b> По каждому расхождению выберите решение. Для массовых расхождений по количеству есть кнопки «всё по спецификации / по планам».</li>
    <li><b>Сохранить в справочник.</b> Заполните «Проект», шифры и секцию на вкладке «Порядок блоков» и нажмите «Сохранить в справочник». Блоки попадут в «Справочник блоков», плиты, коридорные и парапетные панели и вентблоки — в «Справочник доборных изделий». Повторное сохранение той же секции заменяет её строки.</li>
    <li><b>Выгрузить в Excel.</b> Кладочные планы считаются достовернее спецификаций: наименования берутся с планов, а расхождения без явного решения принимаются по плану. Лист «Объемные блоки» — по образцу отдела планирования: шифры и секция (вводятся на вкладке «Порядок блоков»), этаж 01…12, расположение 01…17, наименование блока с плана, уникальный номер и уникальное наименование — формулами, ПНС и ВСП с плана. Листы плит, коридорных и парапетных панелей, вентблоков — по одной строке на штуку. «Сводная» — совпадает ли наименование на кладочном плане с наименованием в спецификации. «Сверка» — все расхождения и решения. Металлоизделия пока не выгружаются.</li>
  </ol>
  <h3>Что проверяется</h3>
  <ul>
    <li><b>Количество</b>: число марок на планах × множитель против суммы по спецификациям.</li>
    <li><b>Есть на плане, нет в спецификации</b> и наоборот.</li>
    <li><b>Разные данные</b> одной марки в разных спецификациях: наименование, обозначение, масса.</li>
    <li><b>Разное написание</b> марки, в том числе латиница вместо кириллицы (O/О, P/Р, C/С…).</li>
    <li><b>Не распознано количество</b> в строке спецификации.</li>
  </ul>
  <h3>Требования к PDF и ограничения</h3>
  <ul>
    <li>Нужен PDF с текстовым слоем (экспорт из AutoCAD/Revit/nanoCAD). Если текст выведен линиями (шрифты SHX) или это скан — марки не прочитаются, лист будет помечен «нет текста».</li>
    <li>Спецификация распознаётся по шапке с графами «Наименование» и «Кол.»; графы определяются по линиям сетки таблицы. Марка берётся из графы «Марка», «Поз.» или из наименования.</li>
    <li>На плане каждая подпись марки считается за один элемент. Подписи вида «ОБ-1 (3 шт.)» или одна выноска на несколько элементов считаются как один — такие случаи видны в расхождениях.</li>
    <li>Название листа и диапазон этажей берутся из основной надписи (правый нижний угол).</li>
    <li>Решения по расхождениям не сохраняются при закрытии страницы — сохраните результат в справочник или выгрузите Excel до закрытия.</li>
  </ul></div>`;
}

/* ================= Просмотр листа ================= */
const V = {idx: null, hl: '', zoom: 1, base: 1};
async function openViewer(idx, hl) {
  V.idx = idx; V.hl = hl || ''; V.zoom = 1;
  const P = S.pages[idx];
  $('#vTitle').textContent = pageLabel(idx) + (P.title ? ' — ' + P.title : '');
  $('#vSub').textContent = P.isPlan ? `${PTYPES[P.ptype] || 'план'}, множитель ${fmtN(P.mult)}` : 'лист не учитывается при подсчёте марок';
  $('#viewer').classList.add('on');
  V.base = ($('#vBody').clientWidth - 40) / P.W;
  await drawViewer(true);
}
async function drawViewer(scrollToHl) {
  const P = S.pages[V.idx];
  const sc = V.base * V.zoom;
  $('#vZoom').textContent = Math.round(V.zoom * 100) + '%';
  const pg = $('#vPage');
  const page = await S.files[P.fi].doc.getPage(P.n);
  const dpr = window.devicePixelRatio || 1;
  const vp = page.getViewport({scale: sc * dpr});
  const cv = document.createElement('canvas');
  cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
  cv.style.width = (vp.width / dpr) + 'px'; cv.style.height = (vp.height / dpr) + 'px';
  const ctx = cv.getContext('2d');
  await page.render({canvasContext: ctx, canvas: cv, viewport: vp, background: '#ffffff'}).promise;
  pg.innerHTML = '';
  pg.style.width = (vp.width / dpr) + 'px';
  pg.appendChild(cv);
  const prefixes = allowedPrefixes();
  for (const t of P.tables) {
    const d = document.createElement('div'); d.className = 'tb';
    Object.assign(d.style, {left: t.bbox[0] * sc + 'px', top: t.bbox[1] * sc + 'px', width: (t.bbox[2] - t.bbox[0]) * sc + 'px', height: (t.bbox[3] - t.bbox[1]) * sc + 'px'});
    d.innerHTML = `<span>${t.isSpec ? 'спецификация: ' + t.rows + ' строк' : 'таблица (не спецификация)'}</span>`;
    pg.appendChild(d);
  }
  let first = null;
  P.occ.forEach((o, k) => {
    if (!prefixes.has(o.cls) || o.deleted) return;
    const d = document.createElement('div');
    const on = counted(P, o, prefixes);
    const elsewhere = occOn(o) && !on && P.isPlan;
    d.className = 'ov' + (on ? '' : ' out') + (V.hl && o.key === V.hl ? ' hl' : '');
    const pad = 1.5;
    Object.assign(d.style, {left: (o.bbox[0] - pad) * sc + 'px', top: (o.bbox[1] - pad) * sc + 'px', width: (o.bbox[2] - o.bbox[0] + 2 * pad) * sc + 'px', height: (o.bbox[3] - o.bbox[1] + 2 * pad) * sc + 'px'});
    if (elsewhere) d.classList.add('other');
    if (o.manual) d.classList.add('man');
    const wh = elsewhere ? countedWhere(P, o) : [];
    d.title = `${o.raw}${on ? (o.user === 'in' ? ' — учитывается (включено вручную)' : '') : elsewhere ? ` — считается на ${wh.length ? 'листе ' + wh.join(', ') : 'другом листе'}` : o.user === 'out' ? ' — не учитывается (исключено вручную)' : ' — не учитывается'}${o.auto === 'out' && !o.user ? ' (похоже на текст примечания)' : ''}\nЩелчок — ${on ? 'не учитывать' : 'учитывать на этом листе'}\n${o.ctx}`;
    d.dataset.k = k;
    const sh = (P.numStart || 1) - 1;
    if (on && o.num) d.insertAdjacentHTML('beforeend', `<span class="nb">${o.num + sh}</span>`);
    if (on && o.blk) d.insertAdjacentHTML('beforeend', `<span class="nb c">→ ${o.blk + sh}</span>`);
    pg.appendChild(d);
    if (V.hl && o.key === V.hl && !first) first = d;
  });
  if (V.hl) {
    for (const r of S.rows) if (r.page === V.idx && r.key === V.hl && r.bbox) {
      const d = document.createElement('div'); d.className = 'ov hl'; d.style.pointerEvents = 'none';
      Object.assign(d.style, {left: r.bbox[0] * sc + 'px', top: (r.bbox[1] - 1) * sc + 'px', width: (r.bbox[2] - r.bbox[0]) * sc + 'px', height: (r.bbox[3] - r.bbox[1] + 2) * sc + 'px'});
      pg.appendChild(d); if (!first) first = d;
    }
  }
  if (scrollToHl && first) {
    if (V.zoom === 1) { V.zoom = 2.5; await drawViewer(true); return; }
    const b = $('#vBody');
    b.scrollTo({left: parseFloat(first.style.left) - b.clientWidth / 2, top: parseFloat(first.style.top) - b.clientHeight / 2});
  }
}
/* Shift+щелчок по пустому месту листа — добавить марку вручную (если инструмент её не нашёл) */
async function addManualMark(e) {
  const P0 = S.pages[V.idx], sc = V.base * V.zoom, rc = $('#vPage').getBoundingClientRect();
  const x = (e.clientX - rc.left) / sc, y = (e.clientY - rc.top) / sc;
  const raw = await promptUser('Марка в этом месте листа — как на чертеже (например, Pk-1003-7A-E):', '');
  if (!raw) return;
  addManualOcc(P0, raw, x, y, true);
}
function addManualOcc(P0, raw, x, y, interactive) {
  const ms = findMarks(raw.trim(), stopSet());
  if (!ms.length) { if (interactive) tellUser(`«${raw}» не похоже на марку изделия. Проверьте написание.`); return null; }
  const m = ms[0];
  // на листе с несколькими схемами — в ту схему, под заголовком которой щёлкнули
  let P = P0;
  if (P0.zones && P0.zoneCount) { const z = zoneOf(P0.zones, x, y); P = S.pages.find(Q => Q.fi === P0.fi && Q.n === P0.n && Q.zone === z) || P0; }
  if (P.occ.some(o => o.manual && !o.deleted && o.key === m.key && Math.abs((o.bbox[0] + o.bbox[2]) / 2 - x) < 3 && Math.abs((o.bbox[1] + o.bbox[3]) / 2 - y) < 3)) return null;
  const o = {raw: m.raw, sfx: m.sfx || '', key: m.key, pre: m.pre, fam: m.fam, cls: m.cls, bbox: [x - 14, y - 3, x + 14, y + 3], auto: 'in', user: 'in', ctx: 'добавлено вручную', ord: null, manual: true, z: P.zone};
  P.occ.push(o);
  if (interactive) { recompute(); drawViewer(false); if (typeof marksChanged === 'function') marksChanged(); orderToast(`Добавлена марка ${m.raw} — ${pageLabel(P.idx)}`); }
  return o;
}
$('#vPage').addEventListener('click', async e => {
  const d = e.target.closest('.ov[data-k]');
  if (!d) { if (e.shiftKey) addManualMark(e); return; }
  const P = S.pages[V.idx], o = P.occ[+d.dataset.k];
  if (o.manual) {
    if (!await askUser(`Удалить марку ${o.raw}, добавленную вручную?`)) return;
    o.deleted = true; o.user = 'out';
    recompute(); drawViewer(false);
    if (typeof marksChanged === 'function') marksChanged();
    return;
  }
  const prefixes = allowedPrefixes();
  const want = counted(P, o, prefixes) ? 'out' : 'in';
  // если без ручной отметки получилось бы то же самое — отметку снимаем
  o.user = null;
  const autoOn = counted(P, o, prefixes);
  o.user = (want === 'in') === autoOn ? null : want;
  recompute();
  drawViewer(false);
  if (typeof marksChanged === 'function') marksChanged();
});
$('#vClose').onclick = () => { $('#viewer').classList.remove('on'); $('#vPage').innerHTML = ''; };
$('#vZoomIn').onclick = () => { V.zoom = Math.min(8, V.zoom * 1.5); drawViewer(false); };
$('#vZoomOut').onclick = () => { V.zoom = Math.max(0.5, V.zoom / 1.5); drawViewer(false); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#viewer').classList.contains('on')) $('#vClose').onclick(); });
document.addEventListener('click', e => {
  const l = e.target.closest('[data-open]');
  if (l && !l.closest('#viewer') && l.dataset.open !== '' && l.dataset.open !== 'null') openViewer(+l.dataset.open, l.dataset.hl);
});

/* ================= XLSX ================= */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC_T[(c ^ u[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let off = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true);
    ch.setUint32(38, 0, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
const xesc = s => String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const colL = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
/* стили: 0 обычный, 1 заголовок листа, 2 шапка, 3 текст, 4 число, 5 число 0.00, 6 текст жёлтый, 7 число жёлтое, 8 число0.00 жёлтое,
   9 итог текст, 10 итог число, 11 текст красный, 12 текст зелёный, 13 подзаголовок, 14 итог число 0.00, 15 число 0.000, 16 итог 0.000, 17 раздел */
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.###"/><numFmt numFmtId="165" formatCode="#,##0.000"/></numFmts>
<fonts count="5"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="13"/><name val="Arial"/></font><font><i/><sz val="9"/><color rgb="FF666666"/><name val="Arial"/></font><font><i/><b/><sz val="10"/><name val="Arial"/></font></fonts>
<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDDE6EE"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFBE2E0"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE2EFDA"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF999999"/></left><right style="thin"><color rgb="FF999999"/></right><top style="thin"><color rgb="FF999999"/></top><bottom style="thin"><color rgb="FF999999"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="18">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="4" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="1" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="4" fontId="1" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="165" fontId="1" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="4" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
function sheetXml(sh) {
  const rowsXml = sh.rows.map((row, ri) => {
    if (!row) return '';
    const cells = row.map((c, ci) => {
      if (c === null || c === undefined) return '';
      const o = typeof c === 'object' ? c : {v: c};
      const ref = colL(ci) + (ri + 1);
      const s = o.s ? ` s="${o.s}"` : '';
      if (o.f) return typeof o.v === 'string' ? `<c r="${ref}"${s} t="str"><f>${xesc(o.f)}</f><v>${xesc(o.v)}</v></c>`
        : `<c r="${ref}"${s}><f>${xesc(o.f)}</f>${typeof o.v === 'number' && isFinite(o.v) ? `<v>${o.v}</v>` : ''}</c>`;
      if (o.v === null || o.v === undefined || o.v === '') return s ? `<c r="${ref}"${s}/>` : '';
      if (typeof o.v === 'number' && isFinite(o.v)) return `<c r="${ref}"${s}><v>${o.v}</v></c>`;
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xesc(o.v)}</t></is></c>`;
    }).join('');
    return `<row r="${ri + 1}"${sh.heights && sh.heights[ri] ? ` ht="${sh.heights[ri]}" customHeight="1"` : ''}>${cells}</row>`;
  }).join('');
  const fz = sh.freeze ? `<pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0">${fz}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="13"/>
<cols>${sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rowsXml}</sheetData>${sh.filter ? `<autoFilter ref="${sh.filter}"/>` : ''}${sh.merges && sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`;
}
function buildXlsx(sheets) {
  const used = new Set();
  sheets.forEach(sh => {
    let n = sh.name.replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31), base = n, k = 2;
    while (used.has(n.toLowerCase())) n = (base.slice(0, 28) + ' ' + k++);
    used.add(n.toLowerCase()); sh.name = n;
  });
  const files = [
    {name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`},
    {name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`},
    {name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xesc('Сверка КЖ2 ' + S.album)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`},
    {name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>
${sheets.map((s, i) => `<sheet name="${xesc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
<definedNames>${sheets.map((s, i) => s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xesc(s.name.replace(/'/g, "''"))}'!${s.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : '').join('')}</definedNames>
<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`},
    {name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`},
    {name: 'xl/styles.xml', data: STYLES},
    ...sheets.map((s, i) => ({name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s)})),
  ];
  return zip(files);
}

/* ================= Выгрузка ================= */
function decisionText(d) {
  const dec = decOf(d);
  const c = dec.choice;
  if (!c) return {text: 'НЕ РЕШЕНО', value: '', done: false};
  const T = {
    qty: {spec: ['Верно по спецификации', d.specQty], plan: ['Верно по планам', d.planQty], manual: ['Указано вручную', dec.value]},
    nospec: {add: ['Добавить в спецификацию', dec.qty !== undefined && dec.qty !== '' ? dec.qty : d.planQty], ignore: ['Не добавлять (не элемент / ошибка чтения)', '']},
    noplan: {keep: ['Оставить в спецификации', d.specQty], remove: ['Исключить из спецификации', 0]},
    parse: {value: ['Количество указано вручную', dec.value], remove: ['Строка исключена', '']},
    spell: {ack: ['Принято к сведению', '']},
    attr: {keep: ['Оставить как есть', '']},
  };
  let r = T[d.type] && T[d.type][c];
  if (!r && c.startsWith('v')) { const v = d.variants[+c.slice(1)]; r = [d.type === 'spell' ? 'Писать марку так' : 'Принять значение', d.field === 'mass' ? v.value : v.value]; }
  if (!r) r = [c, ''];
  if (dec.auto) r = ['По умолчанию (по кладочному плану): ' + r[0].toLowerCase(), r[1]];
  const val = r[1] === '' || r[1] === undefined ? '' : (isNaN(+r[1]) ? r[1] : +r[1]);
  return {text: r[0], value: val, done: true};
}
function discDescr(d) {
  const pages = ps => ps.map(p => pageLabel(p)).join(', ');
  switch (d.type) {
    case 'qty': return `По спецификации ${fmtN(d.specQty)}, по планам ${fmtN(d.planQty)} (${d.planBy.map(x => `${pageLabel(x.page)}: ${x.n}${x.mult !== 1 ? '×' + fmtN(x.mult) : ''}`).join(' + ')})`;
    case 'nospec': return `На планах ${fmtN(d.planQty)} шт. (${d.planBy.map(x => `${pageLabel(x.page)}: ${x.n}${x.mult !== 1 ? '×' + fmtN(x.mult) : ''}`).join(' + ')}), в спецификациях нет`;
    case 'noplan': return `В спецификации ${fmtN(d.specQty)} шт. (${pages(d.pages)}), на планах не найдена`;
    case 'attr': return `${d.fieldName}: ` + d.variants.map(v => `«${d.field === 'mass' ? fmtN(v.value) : v.value}» (${pages(v.pages)})`).join(' / ');
    case 'spell': return d.variants.map(v => `«${v.value}» — ${v.where.join(', ')}`).join('; ');
    case 'parse': return d.text + ` (${pages(d.pages)})`;
  }
  return '';
}
function spellChoice() {
  const m = {};
  for (const d of S.disc) if (d.type === 'spell') { const c = decOf(d).choice; if (c && c.startsWith('v')) m[d.key] = d.variants[+c.slice(1)].value; }
  return m;
}
/* v2.7. Наименование объёмного блока = «Шифр проекта 1» + «Шифр проекта 2» + «-» + «Секция» + марка: 1003-7BT58-…
   С чертежа берётся только марка (BU, BC, BT, BK, PMK); шифр-секция — из полей, введённых при загрузке.
   Подпись шифра на чертеже (в одну строку «1003-2BC58…» или строкой выше «1003-2» / «BC58…») заменяется введённой,
   при несовпадении — предупреждение перед сохранением. СОБ (…-O.L.K / O.L.S / O.L.H, кровельные L.K / L.S), OBC и TK — как раньше, по чертежу. */
const OB_CORE = /(?<!O)(B[UCTK]|PMK)\d{2}/; // OBC (подземные) — по чертежу, решение 03.12
const isSobMark = o => /[-.](?:[OО0]\.)?L\.[KSHКН](?![A-Za-z])/i.test(o.raw || '') || /[-.](?:0\.)?L\.[KSH](?![A-Z])/.test(o.key || ''); // СОБ: O.L.K/O.L.S/O.L.H и кровельные L.K/L.S
const isObMark = o => o && o.fam === 'block' && OB_CORE.test(o.key || '') && !/OBC\d|^TK/.test(o.key || '') && !isSobMark(o);
function ownPrefix() { // «1003-7» из полей; секция «S7» или «07» → «7»
  const st = S.settings || {}, c = toLatin(st.cipher1 || '').trim() + toLatin(st.cipher2 || '').trim();
  const sec = toLatin(st.section || '').trim().replace(/^[A-Za-z]+/, '').replace(/^0+(?=\d)/, '');
  return st.cipher1 && sec ? (c + '-' + sec).replace(/\s+/g, '') : '';
}
const DRAWN_PFX = /^(\d{2,6}-\d{0,3}(?:\.\d+)?|\d{1,3})(?=(OBC|B[UCTK]|PMK)\d)/;
function drawnPrefix(o) { // что написано на чертеже перед маркой (или строкой выше)
  const m = String(o.raw || '').replace(/\s+/g, '').match(DRAWN_PFX);
  return (o.pfx || '') + (m ? m[1] : '');
}
function dispMark(o) { // наименование — как на кладочном плане (или как выбрано в «разном написании»)
  const mark = canonMark(spellChoice()[o.key] || o.raw);
  const own = isObMark(o) ? ownPrefix() : '';
  if (own) return toLatin(own + String(mark).replace(/\s+/g, '').replace(DRAWN_PFX, '')) + (o.sfx || '');
  return toLatin((o.pfx || '') + mark) + (o.sfx || ''); // всё на латинице, с шифром серии и припиской «(U)»
}
function lev(a, b) {
  const m = a.length, n = b.length;
  let prev = Array.from({length: n + 1}, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/* Сверка наименований: блоки — по этажам и позициям, прочие изделия — по альбому целиком.
   Сравниваем с исходными спецификациями (как написано), без решений по расхождениям. */
function compareData() {
  const spec = S.rows.filter(r => !r.excluded && r.key);
  const specB = spec.filter(r => famOf(r.key) === 'block');
  const hasFloors = specB.some(r => r.floors && r.floors.length);
  const gk = f => (f || []).join(',');
  const groups = new Map();
  for (const P of S.pages) {
    if (!P.isPlan || !P.seq || !P.seq.length) continue;
    const k = hasFloors ? (gk(P.floors) || 'p' + P.idx) : 'all';
    const g = groups.get(k) || {floors: hasFloors ? (P.floors || []) : [], plan: [], spec: []};
    const copies = hasFloors ? 1 : Math.max(1, Math.round(P.mult || 1));
    for (let c = 0; c < copies; c++) for (const b of P.seq) { const o = P.occ[b.k]; g.plan.push({pos: b.num, name: dispMark(o), key: o.key, page: P.idx}); }
    groups.set(k, g);
  }
  for (const r of specB) {
    const k = hasFloors ? (gk(r.floors) || 'без этажа') : 'all';
    let g = groups.get(k);
    if (!g) { g = {floors: r.floors || [], plan: [], spec: []}; groups.set(k, g); }
    const per = Math.round((r.qty || 0) / (hasFloors ? Math.max(1, (r.floors || []).length) : 1));
    for (let i = 0; i < per; i++) g.spec.push({name: canonMark(r.mark), key: r.key, page: r.page, used: false});
  }
  const blocks = [];
  for (const g of groups.values()) {
    const res = g.plan.map(p => ({...p}));
    for (const p of res) { const m = g.spec.find(x => !x.used && x.key === p.key); if (m) { m.used = true; p.sp = m; p.res = 'совпадает'; } }
    for (const p of res.filter(p => !p.sp)) {
      let best = null, bd = Infinity;
      for (const x of g.spec) if (!x.used) { const d = lev(p.key, x.key); if (d < bd) { bd = d; best = x; } }
      if (best && bd <= Math.max(3, p.key.length * 0.35)) { best.used = true; p.sp = best; p.res = 'не совпадает'; }
      else p.res = 'нет в спецификации';
    }
    for (const x of g.spec.filter(x => !x.used)) res.push({pos: null, name: '', key: x.key, page: null, sp: x, res: 'нет на кладочном плане'});
    blocks.push({floors: g.floors, rows: res});
  }
  // прочие изделия (кроме блоков, их комплектации и металлоизделий)
  const skip = k => ['block', 'pns', 'vsp', 'npk'].includes(famOf(k)) || !S.settings.check[keyGroup(k, S.rows)];
  const pq = {}, sq = {}, sname = {};
  for (const k in (S.planQty || {})) if (!skip(k)) pq[k] = S.planQty[k];
  for (const r of spec) if (!skip(r.key)) { sq[r.key] = (sq[r.key] || 0) + (r.qty || 0); sname[r.key] ||= canonMark(r.mark); }
  const others = [];
  const keys = [...new Set([...Object.keys(pq), ...Object.keys(sq)])].sort((a, b) => (S.planFirst[a] ?? 1e9) - (S.planFirst[b] ?? 1e9) || a.localeCompare(b, 'ru', {numeric: true}));
  const used = new Set();
  for (const k of keys) {
    if (used.has(k)) continue;
    const pn = (S.planInfo[k] || {}).raw;
    if (k in pq && k in sq) others.push({plan: pn, spec: sname[k], planQty: pq[k], specQty: sq[k], res: Math.abs(pq[k] - sq[k]) < 1e-9 ? 'совпадает' : 'количество не совпадает'});
    else if (k in pq) {
      const cand = keys.filter(x => !used.has(x) && x !== k && x in sq && !(x in pq)).map(x => [x, lev(k, x)]).sort((a, b) => a[1] - b[1])[0];
      if (cand && cand[1] <= Math.max(2, k.length * 0.25)) { used.add(cand[0]); others.push({plan: pn, spec: sname[cand[0]], planQty: pq[k], specQty: sq[cand[0]], res: 'наименование не совпадает'}); }
      else others.push({plan: pn, spec: '', planQty: pq[k], specQty: 0, res: 'нет в спецификации'});
    } else others.push({plan: '', spec: sname[k], planQty: 0, specQty: sq[k], res: 'нет на плане'});
    used.add(k);
  }
  return {blocks, others};
}
/* Отметка из названия монтажного плана → этаж: по разделам спецификаций той же группы
   («Плиты перекрытия на отметке +2.930» в спецификации «2 эт.»; план на отм. +2,760 → 2 этаж) */
function elevFloorMap() {
  const m = {};
  for (const r of S.rows) {
    if (r.excluded || !r.floors || !r.floors.length) continue;
    let es = (String(r.section || '').match(/[+-]?\s?\d{1,3}[.,]\d{3}/g) || []).map(x => parseFloat(x.replace(/\s/g, '').replace(',', '.')));
    // диапазон «+17.980...+24.000» на 3 этажа → три отметки с равным шагом
    if (es.length === 2 && r.floors.length > 2 && /(\.\.\.|…)/.test(r.section)) es = r.floors.map((_, i) => es[0] + (es[1] - es[0]) * i / (r.floors.length - 1));
    const g = r.key ? keyGroup(r.key, S.rows) : rowGroup(r);
    const add = (e, f) => { (m[g] ||= []).push([e, f]); (m._all ||= []).push([e, f]); };
    if (es.length === r.floors.length) es.forEach((e, i) => add(e, r.floors[i]));
    else if (r.floors.length === 1) es.forEach(e => add(e, r.floors[0]));
  }
  return m;
}
function pieceFloor(f, list) {
  if (!(typeof f === 'string' && /^[+-]?\d+[.,]\d{3}$/.test(f)) || !list || !list.length) return f;
  const e = parseFloat(f.replace(',', '.'));
  let best = null, bd = Infinity;
  for (const [se, fl] of list) { const d = se - e; if (d >= -0.05 && d <= 0.6 && d < bd) { bd = d; best = fl; } } // перекрытие — чуть выше отметки монтажного плана
  if (best === null) for (const [se, fl] of list) { const d = Math.abs(se - e); if (d < 0.6 && d < bd) { bd = d; best = fl; } }
  return best === null ? f : best;
}

/* Изделия с планов по порядку (с повторами по этажам) */
function planPieceData(corr) {
  const specBy = {}, accQty = {};
  for (const r of corr) if (r.key) { if (!specBy[r.key]) specBy[r.key] = r; accQty[r.key] = (accQty[r.key] || 0) + (r.qty || 0); }
  const ignored = new Set(S.disc.filter(d => d.type === 'nospec' && (S.decisions[d.id] || {}).choice === 'ignore').map(d => d.key + '|' + d.scope));
  const isIgn = (P, o) => ignored.has(o.key + '|' + (S.scopeOf ? S.scopeOf(P.idx) : 'all'));
  const blocks = [], pieces = {}, cnt = {};
  const allowed = allowedPrefixes();
  const inc = k => { cnt[k] = (cnt[k] || 0) + 1; };
  for (const P of S.pages) {
    if (!P.isPlan || !P.seq || !(P.mult > 0)) continue;
    const copies = Math.max(1, Math.round(P.mult));
    for (let c = 0; c < copies; c++) {
      const floor = floorLabel(P, c);
      for (const b of P.seq) {
        const o = P.occ[b.k];
        if (isIgn(P, o) || !copyCounted(P, o, c, allowed)) continue;
        const ok = x => !isIgn(P, x) && copyCounted(P, x, c, allowed);
        const pns = b.pns.map(i => P.occ[i]).filter(ok), vsp = b.vsp.map(i => P.occ[i]).filter(ok), npk = (b.npk || []).map(i => P.occ[i]).filter(ok);
        blocks.push({P, floor, num: b.num + (P.numStart || 1) - 1, o, spec: specBy[o.key], pns, vsp, npk});
        inc(o.key); pns.forEach(x => inc(x.key)); vsp.forEach(x => inc(x.key)); npk.forEach(x => inc(x.key));
      }
      for (const i of P.pieces) {
        const o = P.occ[i];
        if (isIgn(P, o) || !copyCounted(P, o, c, allowed)) continue;
        const g = keyGroup(o.key, corr);
        if (!S.settings.check[g]) continue; // группы без сверки с планами (металлоизделия) — строками спецификации
        (pieces[g] ||= []).push({P, floor, o, spec: specBy[o.key]});
        inc(o.key);
      }
    }
  }
  return {blocks, pieces, cnt, accQty, specBy};
}
async function exportXlsx() {
  if (!S.pages.length) return;
  const st = S.settings;
  if (!(st.cipher1 && st.cipher2 && st.section) && !await askUser('Не заполнены «Шифр проекта 1», «Шифр проекта 2» или «Секция» (вкладка «Порядок блоков»). В уникальном номере блока эти части будут пустыми.\nВыгрузить всё равно?')) return;
  const open = S.disc.filter(d => !decided(d) && !defaultChoice(d)).length;
  if (open && !await askUser(`Без решения осталось расхождений: ${open} (разные данные в спецификациях или не распознано количество).\nОстальные расхождения без решения будут приняты по кладочным планам.\nВыгрузить?`)) return;
  const {rows, removed} = correctedRows();
  const D = planPieceData(rows);
  const now = new Date().toLocaleString('ru-RU');
  const sub = `Альбом: ${S.album} · выгружено ${now}`;
  const sheets = [];
  const H = v => ({v, s: 2}), T = (v, hl) => ({v, s: hl ? 6 : 3}), N = v => ({v, s: 4});
  // изделия, которых нет на кладочных планах, но по решению оставлены по спецификации
  const specOnly = gid => {
    const out = [];
    for (const r of rows) if (r.key && !(D.cnt[r.key] > 0) && keyGroup(r.key, rows) === gid) out.push({r, n: Math.max(0, Math.round(r.qty || 0))});
    for (const k of Object.keys(D.accQty)) if (D.cnt[k] > 0 && D.accQty[k] > D.cnt[k] && keyGroup(k, rows) === gid) out.push({r: D.specBy[k], n: Math.round(D.accQty[k] - D.cnt[k])});
    return out;
  };
  /* ---- Объемные блоки (по образцу отдела планирования) ---- */
  const ob = [[], [null, ...['№', 'Шифр проекта 1', 'Шифр проекта 2', 'Секция', 'Этаж', 'Расположение', 'Наименование блока', 'Уникальное наименование блока', 'Уникальный номер', 'ПНС', 'ВСП'].map(H)]];
  const addBlock = (fl, pos, name, pns, vsp, hl) => {
    const r = ob.length + 1;
    const c1 = st.cipher1 || '', c2 = st.cipher2 || '', sec = st.section || '';
    const uid = [c1, c2, sec, fl, pos].join('.');
    ob.push([null, N(ob.length - 1), T(c1, !c1), T(c2, !c2), T(sec, !sec), T(fl, !fl), T(pos, hl), T(name, hl),
      {f: `CONCATENATE(H${r},"+",J${r})`, v: `${name}+${uid}`, s: 3}, {f: `C${r}&"."&D${r}&"."&E${r}&"."&F${r}&"."&G${r}`, v: uid, s: 3}, T(pns), T(vsp)]);
  };
  for (const b of D.blocks) addBlock(fmtFloor(b.floor), String(b.num).padStart(2, '0'), dispMark(b.o), b.pns.concat(b.npk || []).map(dispMark).join(', '), b.vsp.map(dispMark).join(', '));
  for (const {r, n} of specOnly('blocks')) {
    if (!famOf(r.key) || famOf(r.key) === 'block') for (let i = 0; i < n; i++) addBlock(fmtFloor(r.floors && r.floors.length === 1 ? r.floors[0] : ''), '', toLatin(canonMark(r.mark)), '', '', true);
  }
  sheets.push({name: 'Объемные блоки', cols: [8.9, 8.7, 14.9, 14.9, 8.7, 8.7, 13.8, 21, 34, 22, 12, 12], rows: ob, freeze: 2, filter: ob.length > 2 ? `B2:L${ob.length}` : null});
  const EF = elevFloorMap();
  /* ---- Листы изделий: № и наименование с кладочного/монтажного плана, по одной строке на штуку ---- */
  for (const [gid, name] of [['slabs', 'Плиты перекрытия'], ['corridor', 'Коридорные панели'], ['parapet', 'Парапетные панели'], ['vent', 'Вентблоки'], ['facade', 'Фасадные панели'], ['other', 'Прочее']]) {
    const out = [[], [null, H('№'), H('Секция'), H('Этаж'), H('Наименование изделия')]];
    const sec = st.section || '';
    const fl = v => { const f = pieceFloor(v, EF[gid] || EF._all); return f === 'кровля' ? 'кровля' : fmtFloor(f); };
    for (const x of D.pieces[gid] || []) { const f = fl(x.floor); out.push([null, N(out.length - 1), T(sec, !sec), T(f, !f || /^[+-]/.test(f)), T(dispMark(x.o))]); }
    if (st.check[gid]) for (const {r, n} of specOnly(gid)) {
      const f = r.floors && r.floors.length === 1 ? fl(r.floors[0]) : '';
      for (let i = 0; i < n; i++) out.push([null, N(out.length - 1), T(sec, !sec), T(f, true), T(toLatin(canonMark(r.mark || r.name)), true)]);
    }
    if (out.length === 2 && (gid === 'facade' || gid === 'other')) continue;
    sheets.push({name, cols: [8.9, 8.7, 8.7, 8.7, 24], rows: out, freeze: 2, filter: out.length > 2 ? `B2:E${out.length}` : null});
  }
  /* ---- Сводная: наименование на кладочном плане ↔ в спецификации ---- */
  const C = compareData();
  const sv0 = [[], [null, ...['№', 'Этаж', 'Расположение', 'Наименование на кладочном плане', 'Наименование в спецификации', 'Результат', 'Лист плана', 'Лист спецификации'].map(H)]];
  let k = 0;
  for (const g of C.blocks) for (const p of g.rows) {
    sv0.push([null, N(++k), T(g.floors.map(fmtFloor).join(', ')), T(p.pos ? String(p.pos).padStart(2, '0') : ''), T(p.name || ''), T(p.sp ? p.sp.name : ''),
      {v: p.res, s: p.res === 'совпадает' ? 12 : 11}, T(p.page !== null && p.page !== undefined ? pageLabel(p.page) : ''), T(p.sp ? pageLabel(p.sp.page) : '')]);
  }
  const blocksEnd = sv0.length;
  if (C.others.length) {
    sv0.push([]);
    sv0.push([null, {v: 'Прочие изделия — по альбому целиком', s: 1}]);
    sv0.push([null, ...['№', 'Наименование на плане', 'Наименование в спецификации', 'На планах, шт', 'В спецификациях, шт', 'Результат'].map(H)]);
    C.others.forEach((o, i) => sv0.push([null, N(i + 1), T(o.plan || ''), T(o.spec || ''), N(o.planQty), N(o.specQty), {v: o.res, s: o.res === 'совпадает' ? 12 : 11}]));
  }
  sheets.push({name: 'Сводная', cols: [8.9, 6, 10, 13, 30, 30, 24, 12, 16], rows: sv0, freeze: 2, filter: k ? `B2:I${blocksEnd}` : null});
  // Сверка
  const sv = [[{v: 'Сверка планов и спецификаций', s: 1}], [{v: `${sub} · режим: ${S.settings.mode === 'album' ? 'по альбому целиком' : 'по листам'} · листы-планы: ${S.pages.filter(p => p.isPlan).map(p => pageLabel(p.idx) + (p.mult !== 1 ? '×' + fmtN(p.mult) : '')).join(', ')}`, s: 13}],
    ['№', 'Тип расхождения', 'Марка', 'Группа', 'Где сверялось', 'По спецификации', 'По планам', 'Описание', 'Решение', 'Принятое значение', 'Комментарий', 'Статус'].map(h => ({v: h, s: 2}))];
  S.disc.forEach((d, i) => {
    const dt = decisionText(d);
    const dec = decOf(d);
    const hasQ = ['qty', 'nospec', 'noplan'].includes(d.type);
    sv.push([{v: i + 1, s: 4}, {v: TYPE_NAMES[d.type], s: 3}, {v: d.mark || d.key, s: 3}, {v: G[d.group] ? G[d.group].name : '', s: 3},
      {v: d.type === 'parse' ? pageLabel(d.pages[0]) : scopeLabel(d.scope), s: 3}, {v: hasQ ? d.specQty : '', s: 4}, {v: hasQ ? d.planQty : '', s: 4},
      {v: discDescr(d), s: 3}, {v: dt.text, s: dt.done ? 3 : 11}, {v: dt.value, s: typeof dt.value === 'number' ? 4 : 3}, {v: dec.comment || '', s: 3},
      {v: !dt.done ? 'не решено' : decOf(d).auto ? 'по умолчанию (по плану)' : 'решено', s: !dt.done ? 11 : decOf(d).auto ? 6 : 12}]);
  });
  if (!S.disc.length) sv.push([{v: 'Расхождений не найдено', s: 13}]);
  const discEnd = sv.length;
  const edits = S.rows.filter(r => r.edits.length || r.excluded);
  const occEdits = [];
  S.pages.forEach(P => P.occ.forEach(o => { if (o.user) occEdits.push({P, o}); }));
  if (edits.length || occEdits.length) {
    sv.push([]);
    sv.push([{v: 'Ручные правки', s: 1}]);
    sv.push(['№', 'Что', 'Марка', 'Лист', 'Наименование', 'Правка'].map(h => ({v: h, s: 2})));
    let k = 1;
    for (const r of edits) sv.push([{v: k++, s: 4}, {v: r.dupOf !== undefined ? 'Повтор спецификации' : r.excluded ? 'Строка спецификации исключена' : 'Правка строки спецификации', s: 3}, {v: r.mark, s: 3}, {v: r.page === null ? '—' : pageLabel(r.page), s: 3}, {v: r.name, s: 3},
      {v: r.dupOf !== undefined ? `повтор спецификации с ${pageLabel(r.dupOf)} — не учитывалась` : r.excluded ? 'исключена вручную' : r.edits.map(e => `${e.field}: «${e.from ?? ''}» → «${e.to ?? ''}»`).join('; '), s: 6}]);
    for (const {P, o} of occEdits) sv.push([{v: k++, s: 4}, {v: 'Подпись марки на плане', s: 3}, {v: o.raw, s: 3}, {v: pageLabel(P.idx), s: 3}, {v: o.ctx, s: 3},
      {v: o.user === 'out' ? 'не учитывать при подсчёте' : 'учитывать при подсчёте', s: 6}]);
  }
  if (removed.length) {
    sv.push([]); sv.push([{v: 'Исключено из спецификаций по решениям', s: 1}]);
    sv.push(['№', 'Марка', 'Лист', 'Наименование', 'Кол-во', 'Причина'].map(h => ({v: h, s: 2})));
    removed.forEach((r, i) => sv.push([{v: i + 1, s: 4}, {v: r.mark, s: 3}, {v: pageLabel(r.page), s: 3}, {v: r.name, s: 3}, {v: r.qty, s: 4}, {v: r._remove, s: 3}]));
  }
  sheets.push({name: 'Сверка', cols: [5, 26, 12, 18, 14, 13, 12, 50, 30, 13, 26, 11], rows: sv, freeze: 3, filter: S.disc.length ? `A3:L${discEnd}` : null, merges: ['A1:L1', 'A2:L2'], heights: {2: 30}});
  const blob = buildXlsx(sheets);
  const fname = `Сверка КЖ2 — ${S.album.slice(0, 80)}.xlsx`.replace(/[\\/:*?"<>|]/g, '_');
  window.__lastXlsx = blob;
  // В артефакте claude.ai файл сохраняется через «downloads» (с подтверждением), на диске — обычной загрузкой
  let dl = null;
  try { if (window.claude && typeof window.claude.use === 'function') dl = await Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(() => r(null), 3000))]); } catch (e) { dl = null; }
  if (dl) {
    try { await dl.save({filename: fname, data: blob}); }
    catch (e) {
      const c = e && e.code;
      if (c === 'declined') return;
      if (c === 'rate_limited') { await tellUser('Окно сохранения уже открыто или было открыто только что. Подождите и нажмите «Выгрузить» ещё раз.'); return; }
      await tellUser('Не удалось сохранить Excel: ' + ((e && e.message) || c || e));
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fname;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('#exportBtn').onclick = exportXlsx;


/* ================================================================
   Справочник проектов: карточки, страница проекта, сохранение альбома
   (данные хранятся в Google Таблице через Google Apps Script)
   ================================================================ */
const APP = {view: 'home', projects: [], loaded: false, cur: null, data: null, tab: 'blocks', q: '', section: null, type: ''};
const ITEM_TYPES = [['slabs', 'Плита МОП (П)'], ['corridor', 'Перегородка МОП (ВСП, ПНС)'], ['parapet', 'Парапет(ПП)'], ['vent', 'ВБК']];
const projKey = (c1, c2) => [c1, c2].map(s => String(s || '').trim()).filter(Boolean).join('.');

/* --- вызов сервера: функция gas(имя, ...аргументы) — в db.js (Supabase) --- */
const errText = e => String((e && e.message) || e).replace(/^Error:\s*/, '').replace(/^Exception:\s*/, '');

/* --- диалог с полем ввода --- */
function promptUser(msg, value) {
  const d = document.getElementById('kzhDlg'), inp = d.querySelector('.inp');
  inp.value = value || '';
  d.classList.add('ask');
  setTimeout(() => { inp.focus(); inp.select(); }, 30);
  return kzhDialog(msg, true).then(ok => { d.classList.remove('ask'); return ok ? inp.value.trim() : null; });
}

/* --- сохранение файла (вне Claude — обычной загрузкой) --- */
async function saveBlob(fname, blob) {
  let dl = null;
  try { if (window.claude && typeof window.claude.use === 'function') dl = await Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(() => r(null), 3000))]); } catch (e) { dl = null; }
  if (dl) { try { await dl.save({filename: fname, data: blob}); } catch (e) { if (!(e && e.code === 'declined')) await tellUser('Не удалось сохранить файл: ' + errText(e)); } return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fname;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* --- переключение экранов --- */
function setView(v) {
  APP.view = v;
  $('#homeView').hidden = v !== 'home';
  $('#projView').hidden = v !== 'proj';
  $('#toolView').hidden = v !== 'tool';
  window.scrollTo(0, 0);
  if (v === 'tool') updateToolCtx();
}

/* ======================= Главная: карточки ======================= */
async function loadHome() {
  setView('home');
  $('#hErr').innerHTML = '';
  if (!APP.loaded) $('#hCards').innerHTML = '<div class="empty">Загружаю проекты…</div>';
  try {
    APP.projects = await gas('getProjects');
    APP.loaded = true;
  } catch (e) {
    $('#hErr').innerHTML = `<div class="pc-err">${esc(errText(e))}</div>`;
    if (!APP.loaded) $('#hCards').innerHTML = '';
    return;
  }
  renderHome();
}
function renderHome() {
  const q = $('#hSearch').value.trim().toLowerCase();
  let list = APP.projects.filter(p => !q || (p.name + ' ' + p.key).toLowerCase().includes(q));
  if (!list.length) list = APP.projects; // в строке — марка или номер, а не проект: карточки не прячем
  $('#hCount').textContent = APP.projects.length ? `Проектов: ${list.length}${list.length !== APP.projects.length ? ' из ' + APP.projects.length : ''}` : '';
  if (!APP.projects.length) {
    $('#hCards').innerHTML = `<div class="pc-empty" style="grid-column:1/-1"><h2>Пока нет ни одного проекта</h2>
      <p>Нажмите «+ Загрузить альбом КЖ2», разберите PDF и сохраните результат в справочник —<br>карточка проекта появится здесь автоматически.</p></div>`;
    return;
  }
  $('#hCards').innerHTML = list.map(p => `<button class="pcard" data-key="${esc(p.key)}">
      <span class="pc-key">${esc(p.key)}</span>
      <span class="pc-name">${esc(p.name)}</span>
      <span class="pc-secs">Секции: ${p.sections.length ? p.sections.map(s => `<span class="sec-chip">${esc(s)}</span>`).join('') : '—'}</span>
      <span class="pc-nums"><span><b>${p.blocks}</b><span>ОБ</span></span><span><b>${p.under || '—'}</b><span>Ниже 00</span></span><span><b>${p.items}</b><span>Доборные</span></span></span>
      <span class="pc-foot">Обновлён ${esc(fmtAt(p.updated))}${p.by ? ' · ' + esc(p.by) : ''}</span>
    </button>`).join('');
}
/* ---------- поиск по всей базе (v3.2) ---------- */
async function globalSearch() {
  const q = $('#hSearch').value.trim();
  const box = $('#hResults');
  if (q.length < 2) { box.innerHTML = ''; APP.sq = ''; return; }
  APP.sq = q;
  box.innerHTML = '<div class="empty">Ищу…</div>';
  let r;
  try { r = await gas('search', q); } catch (e) { box.innerHTML = `<div class="pc-err">${esc(errText(e))}</div>`; return; }
  if (APP.sq !== q) return; // пока искали, запрос уже поменяли
  APP.sres = r; APP.stab = r.nb || !r.ni ? 'blocks' : 'items';
  renderResults();
}
function renderResults() {
  const r = APP.sres, q = APP.sq, box = $('#hResults');
  if (!r) { box.innerHTML = ''; return; }
  if (!r.nb && !r.ni) { box.innerHTML = `<div class="g-res"><div class="g-res-head"><b>Ничего не найдено</b> по «${esc(q)}»</div></div>`; return; }
  const tab = APP.stab, rows = tab === 'blocks' ? r.blocks : r.items, total = tab === 'blocks' ? r.nb : r.ni;
  const hl = v => esc(v).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), m => `<mark>${m}</mark>`);
  let h = `<div class="g-res"><div class="g-res-head"><b>Найдено: блоков — ${r.nb}, доборных — ${r.ni}</b>
    <span class="spacer" style="flex:1"></span>
    <button class="btn small${tab === 'blocks' ? ' primary' : ''}" data-stab="blocks">Блоки ${r.nb}</button>
    <button class="btn small${tab === 'items' ? ' primary' : ''}" data-stab="items">Доборные ${r.ni}</button>
    <button class="btn small" data-sclear="1">✕ Очистить</button></div>`;
  let grp = null;
  h += '<table class="grid"><tbody>';
  for (const x of rows) {
    const g = x.project_key + '|' + x.section;
    if (g !== grp) { grp = g; h += `<tr class="section"><td colspan="6"><b>${esc(x.project_name)}</b> · ${esc(x.project_key)} · секция ${esc(x.section)}</td></tr>`; }
    h += tab === 'blocks'
      ? `<tr><td class="num">${esc(x.floor)}</td><td class="num">${esc(x.pos)}</td><td class="mono">${hl(x.name)}</td><td class="mono muted">${hl(x.uid)}</td><td class="mono small">${hl([x.pns, x.vsp, x.npk].filter(Boolean).join(', '))}</td><td style="text-align:right"><button class="btn small" data-go="${esc(x.project_key)}" data-gsec="${esc(x.section)}" data-gfl="${esc(x.floor)}">Открыть →</button></td></tr>`
      : `<tr><td class="num">${esc(x.floor)}</td><td colspan="2">${esc(x.type)}</td><td class="mono">${hl(x.name)}</td><td></td><td style="text-align:right"><button class="btn small" data-go="${esc(x.project_key)}" data-gsec="${esc(x.section)}" data-gfl="${esc(x.floor)}" data-gitems="1">Открыть →</button></td></tr>`;
  }
  h += '</tbody></table>';
  if (total > rows.length) h += `<p class="small muted" style="padding:8px 14px">Показаны первые ${rows.length} из ${total}. Уточните запрос.</p>`;
  box.innerHTML = h + '</div>';
}
function fmtAt(s) { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}:\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}` : String(s || ''); }
$('#hSearch').addEventListener('input', () => { renderHome(); clearTimeout(APP.st); const v = $('#hSearch').value.trim(); if (!v) { APP.sres = null; APP.sq = ''; renderResults(); } else if (v.length >= 3) APP.st = setTimeout(globalSearch, 600); });
$('#hForm').addEventListener('submit', e => { e.preventDefault(); clearTimeout(APP.st); globalSearch(); });
$('#hReload').onclick = loadHome;
$('#hCards').addEventListener('click', e => { const c = e.target.closest('.pcard'); if (c) openProject(c.dataset.key); });
$('#hResults').addEventListener('click', e => {
  const t = e.target.closest('[data-stab]'); if (t) { APP.stab = t.dataset.stab; renderResults(); return; }
  if (e.target.closest('[data-sclear]')) { $('#hSearch').value = ''; APP.sres = null; APP.sq = ''; renderResults(); renderHome(); $('#hSearch').focus(); return; }
  const g = e.target.closest('[data-go]');
  if (g) openProject(g.dataset.go, g.dataset.gsec, {floor: g.dataset.gfl, tab: g.dataset.gitems ? 'items' : 'blocks', q: APP.sq});
});
$('#hNew').onclick = () => startUpload(null);

/* ======================= Страница проекта: карточки секций → справочник секции ======================= */
async function openProject(key, section, opt) {
  opt = opt || {};
  APP.cur = key; APP.data = null; APP.q = opt.q || ''; APP.type = ''; APP.section = section || null; APP.tab = opt.tab || 'blocks'; APP.part = opt.floor ? (opt.floor === '00' ? 'under' : 'above') : ''; APP.edit = false; APP.pend = {blocks: {}, items: {}};
  $('#pQ').value = APP.q;
  setView('proj');
  const p = APP.projects.find(x => x.key === key);
  $('#pTitle').textContent = p ? p.name : key;
  $('#pSub').textContent = 'Шифр ' + key;
  $('#pTabs').hidden = true; $('#pTools').hidden = true;
  $('#pBody').innerHTML = '<div class="empty">Загружаю справочник…</div>';
  try { APP.data = await gas('getProject', key); }
  catch (e) { $('#pBody').innerHTML = `<div class="pc-err">${esc(errText(e))}</div>`; return; }
  if (APP.section && !APP.data.sections.some(s => s.section === APP.section)) APP.section = null;
  renderProject();
}
function colIdx(tbl, name) { return tbl.head.indexOf(name); }
const secRows = (tbl, sec) => { const i = colIdx(tbl, 'Секция'); return tbl.rows.filter(r => r[i] === sec); };
function openSection(sec) { APP.edit = false; APP.pend = {blocks: {}, items: {}}; APP.section = sec; APP.tab = 'blocks'; APP.q = ''; APP.type = ''; APP.part = ''; $('#pQ').value = ''; window.scrollTo(0, 0); renderProject(); }
function renderProject() {
  const D = APP.data;
  if (!D) return;
  const p = D.project, S1 = APP.section ? D.sections.find(s => s.section === APP.section) : null;
  const inSec = !!S1;
  // шапка: уровень проекта или уровень секции
  $('#pBack').textContent = inSec ? '← Секции' : '← Проекты';
  $('#pRename').hidden = inSec;
  $('#pDelSec').hidden = !inSec;
  $('#pXlsx').textContent = inSec ? `Скачать Excel секции ${S1.section}` : 'Скачать Excel проекта';
  $('#pUpload').textContent = inSec ? 'Загрузить альбом секции заново' : '+ Загрузить альбом в проект';
  $('#pTabs').hidden = !inSec; $('#pTools').hidden = !inSec;
  if (!inSec) {
    $('#pTitle').textContent = p.name;
    $('#pSub').textContent = `Шифр ${p.key} · секций: ${D.sections.length} · ОБ: ${p.blocks} · Ниже 00: ${p.under || 0} · Доборные: ${p.items} · обновлён ${fmtAt(p.updated)}${p.by ? ' · ' + p.by : ''}`;
    return renderSectionCards();
  }
  $('#pTitle').textContent = `Секция ${S1.section}`;
  $('#pSub').textContent = `${p.name} · шифр ${p.key}` + (S1.ver ? ` · версия КЖ ${S1.ver.n} от ${fmtAt(S1.ver.at).slice(0, 10)}${S1.ver.issued ? ' (' + S1.ver.issued + ')' : ''}` : '') + (S1.album ? ` · альбом «${S1.album}» (${fmtAt(S1.at)})` : '') + (S1.albumUnder ? ` · ниже 00: «${S1.albumUnder}» (${fmtAt(S1.atUnder)})` : '');
  const tb = {head: D.blocks.head, rows: secRows(D.blocks, S1.section)}, ti = {head: D.items.head, rows: secRows(D.items, S1.section)};
  $('#pcB').textContent = tb.rows.length;
  $('#pcI').textContent = ti.rows.length;
  document.querySelectorAll('#pTabs button').forEach(b => b.classList.toggle('on', b.dataset.pt === APP.tab));
  $('#pType').innerHTML = `<option value="">Все типы изделий</option>` + ITEM_TYPES.map(([, n]) => `<option${n === APP.type ? ' selected' : ''}>${esc(n)}</option>`).join('');
  $('#pType').hidden = APP.tab !== 'items';
  const tbl = APP.tab === 'blocks' ? tb : ti;
  const iFl = colIdx(tbl, 'Этаж'), iNpk = colIdx(tbl, 'НПК');
  const nUnder = tb.rows.filter(r => r[colIdx(tb, 'Этаж')] === '00').length;
  const hasUnder = APP.tab === 'blocks' && nUnder > 0;
  $('#pPart').hidden = !hasUnder;
  if (hasUnder) $('#pPart').innerHTML = [['', `Все ${tb.rows.length}`], ['under', `Ниже 00 · ${nUnder}`], ['above', `ОБ · ${tb.rows.length - nUnder}`]]
    .map(([v, t]) => `<button class="btn small${(APP.part || '') === v ? ' primary' : ''}" data-part="${v}">${t}</button>`).join(' ');
  const showNpk = APP.tab === 'blocks' && (APP.edit || tb.rows.some(r => r[iNpk]));
  updateEditBar();
  updateVerBtn();
  const cols = APP.tab === 'blocks'
    ? ['Этаж', 'Расположение', 'Наименование блока', 'Уникальный номер', 'Уникальное наименование блока', 'ПНС', 'ВСП'].concat(showNpk ? ['НПК'] : [])
    : ['Тип изделия', 'Этаж', 'Наименование изделия'];
  const ix = cols.map(c => colIdx(tbl, c));
  const iType = colIdx(tbl, 'Тип изделия');
  const q = APP.q.toLowerCase();
  const partOk = r => !hasUnder || !APP.part || (APP.part === 'under') === (r[iFl] === '00');
  const rows = tbl.rows.filter(r => partOk(r) && (APP.tab !== 'items' || !APP.type || r[iType] === APP.type) && (!q || ix.some(i => String(r[i]).toLowerCase().includes(q))));
  $('#pCount').textContent = `Строк: ${rows.length}${rows.length !== tbl.rows.length ? ' из ' + tbl.rows.length : ''}`;
  if (!tbl.rows.length) { $('#pBody').innerHTML = `<div class="empty">В этом справочнике секции нет строк.</div>`; return; }
  const LIMIT = 3000;
  const wrap = new Set(['ПНС', 'ВСП', 'НПК', 'Уникальное наименование блока']);
  const delCol = APP.edit ? 1 : 0; // ручное удаление строк (3.4)
  let prevPart = null, prevType = null, h = `<table class="grid"><thead><tr><th class="num">№</th>${cols.map(c => `<th>${esc(c)}</th>`).join('')}${delCol ? '<th>Удалить</th>' : ''}</tr></thead><tbody>`;
  rows.slice(0, LIMIT).forEach((r, n) => {
    if (APP.tab === 'items' && r[iType] !== prevType) { prevType = r[iType]; h += `<tr class="section"><td colspan="${cols.length + 1 + delCol}">${esc(prevType)}</td></tr>`; }
    const part = r[iFl] === '00' ? 'Ниже 00' : 'ОБ';
    if (hasUnder && !APP.part && part !== prevPart) { prevPart = part; h += `<tr class="section"><td colspan="${cols.length + 1 + delCol}">${part}</td></tr>`; }
    const del = APP.edit && r._id && APP.pend[APP.tab][r._id] && APP.pend[APP.tab][r._id].del;
    h += `<tr class="${r._ed && r._ed.length ? 'edited' : ''}${del ? ' rdel-on' : ''}"><td class="num">${n + 1}</td>${ix.map((i, k) => cellHtml(r, i, cols[k], wrap)).join('')}${delCol ? `<td>${r._id ? `<button class="btn small rdel" data-del="${r._id}" title="${del ? 'Не удалять' : 'Удалить строку'}">${del ? '↺' : '✕'}</button>` : ''}</td>` : ''}</tr>`;
  });
  h += '</tbody></table>';
  if (rows.length > LIMIT) h += `<p class="small muted">Показаны первые ${LIMIT} строк. Уточните поиск или скачайте Excel.</p>`;
  $('#pBody').innerHTML = h;
}
/* ---------- ручные правки (v3.1): наименование блока, ПНС / ВСП / НПК, наименование доборного ---------- */
const EDIT_FIELDS = {blocks: {'Наименование блока': 'name', 'ПНС': 'pns', 'ВСП': 'vsp', 'НПК': 'npk'}, items: {'Наименование изделия': 'name'}};
APP.edit = false; APP.pend = {blocks: {}, items: {}};
const canEdit = () => { const u = window.SPR_USER; return !!(u && (u.role === 'admin' || u.role === 'editor')); };
const pendCount = () => Object.keys(APP.pend.blocks).length + Object.keys(APP.pend.items).length;
function cellHtml(r, i, col, wrap) {
  const f = EDIT_FIELDS[APP.tab][col], cls = (wrap.has(col) ? 'wrap' : '') + (/Наименование|номер/.test(col) ? ' mono' : '');
  const manual = f && r._ed && r._ed.includes(f);
  if (APP.edit && f && r._id && !(APP.pend[APP.tab][r._id] || {}).del) {
    const p = APP.pend[APP.tab][r._id], v = p && f in p ? p[f] : r[i];
    return `<td class="${cls}"><input class="ced${p && f in p ? ' changed' : ''}" data-id="${r._id}" data-f="${f}" data-orig="${esc(r[i])}" value="${esc(v)}" spellcheck="false"></td>`;
  }
  return `<td class="${cls}">${esc(r[i])}${manual ? '<span class="edm" title="Исправлено вручную">✎</span>' : ''}</td>`;
}
function updateVerBtn() {
  let b = $('#pVerBtn');
  if (!b) {
    b = document.createElement('button'); b.id = 'pVerBtn'; b.className = 'btn small'; b.textContent = '🕘 Версии КЖ';
    b.title = 'Версии КЖ этой секции: что выдано, памятки, изменения между загрузками';
    b.onclick = showVersions;
    const bar = $('#pEditBar');
    if (bar) bar.before(b); else $('#pTools').appendChild(b);
  }
  b.hidden = !APP.section;
}
function updateEditBar() {
  let bar = $('#pEditBar');
  if (!bar) {
    bar = document.createElement('span'); bar.id = 'pEditBar';
    $('#pTools').appendChild(bar);
    bar.addEventListener('click', e => { const b = e.target.closest('button'); if (b) editAction(b.dataset.ea); });
  }
  const show = !!(APP.section && canEdit());
  bar.hidden = !show;
  if (!show) return;
  const n = pendCount();
  bar.innerHTML = APP.edit
    ? `<button class="btn small primary" data-ea="save"${n ? '' : ' disabled'}>Сохранить${n ? ' (' + n + ')' : ''}</button> <button class="btn small" data-ea="cancel">Отмена</button>`
    : `<button class="btn small" data-ea="start" title="Исправить наименования, ПНС / ВСП / НПК, наименования доборных; удалить строку">✎ Править</button>`;
}
async function confirmLeaveEdit() {
  if (!APP.edit) return true;
  if (pendCount() && !await askUser(`Есть несохранённые правки (${pendCount()}). Выйти без сохранения?`)) return false;
  APP.edit = false; APP.pend = {blocks: {}, items: {}};
  return true;
}
async function editAction(a) {
  if (a === 'start') { APP.edit = true; APP.pend = {blocks: {}, items: {}}; renderProject(); return; }
  if (a === 'cancel') { if (await confirmLeaveEdit()) renderProject(); return; }
  if (a !== 'save' || !pendCount()) return;
  const B = Object.entries(APP.pend.blocks).map(([id, o]) => o.del ? {id: +id, del: true} : {id: +id, ...o});
  const I = Object.entries(APP.pend.items).map(([id, o]) => o.del ? {id: +id, del: true} : {id: +id, ...o});
  if (I.some(o => !o.del && !String(o.name || '').trim())) { await tellUser('Наименование доборного изделия не может быть пустым.'); return; }
  const nDel = B.filter(o => o.del).length + I.filter(o => o.del).length;
  if (nDel && !await askUser(`Удалить строк: ${nDel}?\nУдаление записывается в журнал правок. При следующей загрузке КЖ эти позиции не вернутся сами: в окне изменений они будут неотмеченными с пометкой «удалено вручную».`)) return;
  busy(true, 'Сохраняю правки…', .5);
  try {
    const r = await gas('editRows', {blocks: B, items: I});
    busy(false);
    APP.edit = false; APP.pend = {blocks: {}, items: {}};
    await tellUser(`Сохранено: блоков — ${r.blocks}, доборных — ${r.items}${r.deleted ? `, удалено строк — ${r.deleted}` : ''}. Правки записаны в журнал и сохранятся при повторной загрузке альбома.`);
    APP.loaded = false;
    openProject(APP.cur, APP.section);
  } catch (e) { busy(false); tellUser('Не удалось сохранить правки: ' + errText(e)); }
}
$('#pBody').addEventListener('click', e => { // ручное удаление строки (3.4): отметить / снять отметку
  const b = e.target.closest('[data-del]'); if (!b || !APP.edit) return;
  const P = APP.pend[APP.tab], id = b.dataset.del;
  if (P[id] && P[id].del) delete P[id]; else P[id] = {del: true};
  renderProject();
});
$('#pBody').addEventListener('input', e => {
  const t = e.target.closest('.ced'); if (!t) return;
  const P = APP.pend[APP.tab], id = t.dataset.id, f = t.dataset.f;
  const o = P[id] || (P[id] = {});
  if (t.value.trim() === t.dataset.orig) delete o[f]; else o[f] = t.value;
  if (!Object.keys(o).length) delete P[id];
  t.classList.toggle('changed', f in o);
  updateEditBar();
});
(function () {
  const st = document.createElement('style');
  st.textContent = `#pBody input.ced{width:100%;min-width:90px;box-sizing:border-box;font:inherit;font-size:13px;border:1px solid #cbd5e1 !important;border-radius:5px !important;padding:3px 6px !important;background:#fff !important;color:#111827 !important;box-shadow:none !important}
#pBody input.ced[data-f=name]{min-width:220px}
#pBody input.ced:focus{outline:none;border-color:#3b82f6 !important;box-shadow:0 0 0 2px #dbeafe !important}
#pBody tr.rdel-on td{text-decoration:line-through;color:#b42318;background:#fdf1f1}#pBody tr.rdel-on td:last-child{text-decoration:none}
#pBody .rdel{padding:0 7px;color:#b42318}
#pBody input.ced.changed{border-color:#f59e0b !important;background:#fff4d6 !important}
.edm{color:#3b82f6;margin-left:5px;font-size:11px;cursor:help}#pEditBar{margin-left:auto;display:inline-flex;gap:6px}#pVerBtn{margin-left:auto}#pVerBtn+#pEditBar{margin-left:6px}`;
  document.head.appendChild(st);
})();

function renderSectionCards() {
  const D = APP.data;
  if (!D.sections.length) { $('#pBody').innerHTML = '<div class="pc-empty"><h2>В проекте нет секций</h2><p>Нажмите «+ Загрузить альбом в проект».</p></div>'; return; }
  $('#pBody').innerHTML = `<div class="pcards">` + D.sections.map(s => `<button class="pcard scard" data-sec="${esc(s.section)}">
      <span class="pc-key">Секция</span>
      <span class="pc-name sc-num">${esc(s.section)}</span>
      <span class="pc-nums"><span><b>${s.blocks}</b><span>ОБ</span></span><span><b>${s.under || '—'}</b><span>Ниже 00</span></span><span><b>${s.items}</b><span>Доборные</span></span></span>
      <span class="pc-secs" title="${esc(s.album)}">Альбом: ${esc(s.album || '—')}</span>
      ${s.albumUnder ? `<span class="pc-secs" title="${esc(s.albumUnder)}">Ниже 00: ${esc(s.albumUnder)}</span>` : ''}
      ${s.ver ? `<span class="pc-secs" title="${esc(s.ver.issued || '')}">Версия КЖ ${s.ver.n} · ${esc(fmtAt(s.ver.at).slice(0, 10))}${s.ver.issued ? ' · ' + esc(s.ver.issued) : ''}</span>` : ''}
      <span class="pc-foot">Загружено ${esc(fmtAt(s.at > s.atUnder ? s.at : s.atUnder))}${(s.at > s.atUnder ? s.by : s.byUnder) ? ' · ' + esc(s.at > s.atUnder ? s.by : s.byUnder) : ''}</span>
    </button>`).join('') + `</div>
    <p class="small muted" style="margin-top:12px">Каждая секция — результат одного загруженного альбома КЖ2. Повторная загрузка той же секции сохраняет уже загруженное (расположение, ПНС/ВСП, ручные правки) и добавляет новое; отличия нового КЖ показываются на подтверждение. У каждой загрузки — версия КЖ с датой и памяткой.</p>`;
}
$('#pTabs').addEventListener('click', async e => { const b = e.target.closest('button'); if (!b || b.dataset.pt === APP.tab) return; if (!await confirmLeaveEdit()) return; APP.tab = b.dataset.pt; renderProject(); });
$('#pType').onchange = e => { APP.type = e.target.value; renderProject(); };
$('#pPart').addEventListener('click', e => { const b = e.target.closest('[data-part]'); if (b) { APP.part = b.dataset.part; renderProject(); } });
$('#pQ').addEventListener('input', e => { APP.q = e.target.value.trim(); clearTimeout(APP.qt); APP.qt = setTimeout(renderProject, 150); });
$('#pBack').onclick = async () => { if (!await confirmLeaveEdit()) return; if (APP.section) { APP.section = null; window.scrollTo(0, 0); renderProject(); } else loadHome(); };
$('#pUpload').onclick = async () => { if (!await confirmLeaveEdit()) return; if (APP.data) startUpload(APP.data.project, APP.section || undefined); };
$('#pBody').addEventListener('click', e => { const c = e.target.closest('[data-sec]'); if (c) openSection(c.dataset.sec); });
$('#pDelSec').onclick = async () => {
  const sec = APP.section, p = APP.data && APP.data.project;
  if (!sec || !p) return;
  if (!await askUser(`Удалить секцию ${sec} из проекта «${p.name}»?\nВсе её строки в обоих справочниках будут удалены. Отменить это нельзя.`)) return;
  busy(true, 'Удаляю секцию…', .5);
  try {
    const r = await gas('deleteSection', p.key, sec);
    busy(false);
    if (r.projectDeleted) { await tellUser('Секций не осталось — карточка проекта удалена.'); loadHome(); return; }
    openProject(p.key);
  } catch (e) { busy(false); tellUser('Не удалось удалить: ' + errText(e)); }
};
$('#pRename').onclick = async () => {
  if (!APP.data) return;
  const p = APP.data.project;
  const name = await promptUser(`Новое название проекта (шифр ${p.key}):`, p.name);
  if (!name || name === p.name) return;
  busy(true, 'Переименовываю…', .5);
  try { await gas('renameProject', p.key, name); busy(false); const x = APP.projects.find(z => z.key === p.key); if (x) x.name = name; openProject(p.key); }
  catch (e) { busy(false); tellUser('Не удалось переименовать: ' + errText(e)); }
};
$('#pXlsx').onclick = () => {
  const D = APP.data;
  if (!D) return;
  if (!APP.section) return exportProjectXlsx(D);
  exportProjectXlsx({project: D.project, blocks: {head: D.blocks.head, rows: secRows(D.blocks, APP.section)}, items: {head: D.items.head, rows: secRows(D.items, APP.section)}}, APP.section);
};

function exportProjectXlsx(D, section) {
  const H = v => ({v, s: 2}), T = v => ({v, s: 3}), N = v => ({v, s: 4});
  const mk = (tbl, cols) => {
    const ix = cols.map(c => colIdx(tbl, c));
    const rows = [[], [null, H('№'), ...cols.map(H)]];
    tbl.rows.forEach((r, n) => rows.push([null, N(n + 1), ...ix.map(i => T(r[i]))]));
    return rows;
  };
  const bc = ['Проект', 'Шифр проекта 1', 'Шифр проекта 2', 'Секция', 'Этаж', 'Расположение', 'Наименование блока', 'Уникальное наименование блока', 'Уникальный номер', 'ПНС', 'ВСП', 'НПК'];
  const icc = ['Проект', 'Шифр проекта 1', 'Шифр проекта 2', 'Секция', 'Тип изделия', 'Этаж', 'Наименование изделия'];
  const b = mk(D.blocks, bc), i = mk(D.items, icc);
  const L = n => colL(n);
  const sheets = [
    {name: 'Справочник блоков', cols: [3, 6, 24, 14, 14, 8, 8, 12, 20, 34, 22, 16, 16, 16], rows: b, freeze: 2, filter: b.length > 2 ? `B2:${L(bc.length + 1)}${b.length}` : null},
    {name: 'Справочник доборных изделий', cols: [3, 6, 24, 14, 14, 8, 20, 8, 26], rows: i, freeze: 2, filter: i.length > 2 ? `B2:${L(icc.length + 1)}${i.length}` : null},
  ];
  const fname = `Справочник ${D.project.key}${section ? ' секция ' + section : ''} — ${D.project.name}`.slice(0, 120).replace(/[\\/:*?"<>|]/g, '_') + '.xlsx';
  saveBlob(fname, buildXlsx(sheets));
}

/* ======================= Загрузка альбома в проект ======================= */
function startUpload(project, section) {
  if (project) {
    S.settings.project = project.name;
    S.settings.cipher1 = project.c1;
    S.settings.cipher2 = project.c2;
    if (section !== undefined) S.settings.section = section;
    saveFields();
  }
  setView('tool');
  if (S.pages.length) renderCurrent();
}
function updateToolCtx() {
  const st = S.settings, key = projKey(st.cipher1, st.cipher2);
  $('#toolCtx').textContent = st.project || key ? `Проект: ${st.project || '—'}${key ? ' · ' + key : ''}${st.section ? ' · секция ' + st.section : ''}` : 'Проект не выбран';
}
function onFieldChange(t) {
  const st = S.settings;
  if (t.dataset.fld === 'roofFloor' && /кров|krov|kpov/i.test(st.roofFloor)) { st.roofFloor = ''; t.value = ''; saveFields(); } // «кровля» здесь не нужна — доборные кровли и так пишутся «кровля»
  if (['cipher1', 'cipher2', 'section', 'roofFloor'].includes(t.dataset.fld) && hasCyr(st[t.dataset.fld])) { // шифры и секция — только латиница
    st[t.dataset.fld] = toLatin(st[t.dataset.fld]); t.value = st[t.dataset.fld]; saveFields();
  }
  if ((t.dataset.fld === 'cipher1' || t.dataset.fld === 'cipher2') && !st.project) {
    const p = APP.projects.find(x => x.key === projKey(st.cipher1, st.cipher2));
    if (p) { st.project = p.name; saveFields(); const f = document.querySelector('[data-fld="project"]'); if (f) f.value = p.name; }
  }
  updateToolCtx();
}
$('#toolBack').onclick = () => { if (APP.data && APP.cur) openProject(APP.cur, APP.section || undefined); else loadHome(); };

/* Строки для справочника — только то, что нарисовано на планах (П2): по одному листу на этаж и вид изделия.
   Изделия, которые есть только в спецификации, в справочник не попадают — они показываются перед сохранением. */
function collectDirectory() {
  const st = S.settings;
  const {rows} = correctedRows();
  const D = planPieceData(rows);
  const proj = st.project || '', c1 = toLatin(st.cipher1), c2 = toLatin(st.cipher2), sec = toLatin(st.section);
  const blocks = [], blockSrc = [], items = [], itemSrc = [], pfxDiff = [];
  for (const b of D.blocks) {
    const fl = fmtFloor(b.floor), pos = String(b.num).padStart(2, '0'), name = dispMark(b.o);
    const uid = [c1, c2, sec, fl, pos].join('.');
    blocks.push([proj, c1, c2, sec, fl, pos, name, `${name}+${uid}`, uid, b.pns.map(dispMark).join(', '), b.vsp.map(dispMark).join(', '), (b.npk || []).map(dispMark).join(', ')]);
    blockSrc.push(pageLabel(b.P.idx));
    const own = isObMark(b.o) ? ownPrefix() : '', drawn = own ? drawnPrefix(b.o) : '';
    if (drawn && drawn !== (/-/.test(drawn) ? own : own.split('-').pop())) pfxDiff.push(`${fl} эт., поз. ${pos}: на чертеже «${drawn}», будет «${own}» (${pageLabel(b.P.idx)})`);
  }
  for (const [gid, tname] of ITEM_TYPES) {
    for (const x of D.pieces[gid] || []) {
      items.push([proj, c1, c2, sec, tname, x.floor === 'кровля' ? 'кровля' : fmtFloor(x.floor), dispMark(x.o)]); // доборные на кровле — этаж «кровля» (v3.1.2)
      itemSrc.push(pageLabel(x.P.idx));
    }
  }
  return {blocks, items, blockSrc, itemSrc, pfxDiff};
}

/* Проверки перед сохранением: у каждой строки этаж (П3), уникальный номер не повторяется (П4) */
function directoryProblems(dir) {
  const roof = S.settings.roofFloor || 'кровля';
  const okFloor = f => /^\d{2,}$/.test(f) || f === roof || f === 'кровля';
  const noFloor = [];
  dir.blocks.forEach((r, i) => { if (!okFloor(r[4])) noFloor.push(`${r[6]} — ${dir.blockSrc[i]}${r[4] ? ` (этаж «${r[4]}»)` : ''}`); });
  dir.items.forEach((r, i) => { if (!okFloor(r[5])) noFloor.push(`${r[6]} — ${dir.itemSrc[i]}${r[5] ? ` (этаж «${r[5]}»)` : ''}`); });
  const seen = {}, dup = [];
  dir.blocks.forEach((r, i) => { const u = r[8]; if (seen[u] !== undefined) dup.push(`${u}: ${dir.blocks[seen[u]][6]} (${dir.blockSrc[seen[u]]}) и ${r[6]} (${dir.blockSrc[i]})`); else seen[u] = i; });
  return {noFloor, dup};
}
const listLines = (arr, n = 12) => arr.slice(0, n).map(x => '• ' + x).join('\n') + (arr.length > n ? `\n… и ещё ${arr.length - n}` : '');

/* Расхождения со спецификацией — для сведения (в справочник не попадают) */
function specDiffLines() {
  const out = [];
  for (const d of S.disc) {
    if (d.type === 'qty') out.push(`${toLatin(d.mark)}: на планах ${fmtN(d.planQty)}, в спецификации ${fmtN(d.specQty)}`);
    else if (d.type === 'noplan') out.push(`${toLatin(d.mark)}: только в спецификации (${fmtN(d.specQty)} шт.)`);
    else if (d.type === 'nospec') out.push(`${toLatin(d.mark)}: только на планах (${fmtN(d.planQty)} шт.)`);
  }
  return out;
}

/* Сверка по этажам: спецификация разбита по отметкам («Плиты перекрытия на отметке +5.940») — переводим их в этажи
   и сравниваем с тем, что нарисовано на плане этого этажа. Так пропуск на одном этаже виден, даже если итог совпал. */
function specFloors(r) {
  const map = S.elevMap || [];
  const lv = v => { let best = null, bd = 0.45; for (const [e, fl] of map) { const d = Math.abs(e - v); if (d < bd) { bd = d; best = fl; } } return best; };
  const e = elevationsOf(r.section || '');
  if (e.range && e.list.length === 2) {
    const [a, b] = e.list;
    const fl = [...new Set(map.filter(([v]) => v >= a - 0.45 && v <= b + 0.45).map(([, f]) => f))];
    return fl;
  }
  if (e.list.length) { const fl = e.list.map(lv); return fl.every(f => f !== null) ? fl : []; }
  return [];
}
function floorDiffLines() {
  const {rows} = correctedRows();
  const D = planPieceData(rows);
  const plan = {}, spec = {}, keysOk = new Set(), name = {};
  const add = (m, k, f, n) => { (m[k] ||= {})[String(f)] = (m[k][String(f)] || 0) + n; };
  for (const b of D.blocks) { add(plan, b.o.key, b.floor, 1); name[b.o.key] ||= dispMark(b.o); }
  for (const g in D.pieces) for (const x of D.pieces[g]) { add(plan, x.o.key, x.floor, 1); name[x.o.key] ||= dispMark(x.o); }
  for (const r of S.rows) {
    if (r.excluded || !r.key || !(r.qty > 0)) continue;
    const fl = specFloors(r);
    if (!fl.length || r.qty % fl.length) { keysOk.add('!' + r.key); continue; } // этаж строки не определён — эту марку по этажам не сверяем
    fl.forEach(f => add(spec, r.key, f, r.qty / fl.length));
    keysOk.add(r.key);
    name[r.key] ||= toLatin(canonMark(r.mark));
  }
  const out = [];
  const fmtF = f => f === 'кровля' ? 'кровля' : f + ' эт.';
  for (const k of keysOk) {
    if (k.startsWith('!') || keysOk.has('!' + k) || !plan[k]) continue;
    const fs = [...new Set([...Object.keys(spec[k] || {}), ...Object.keys(plan[k] || {})])].sort((a, b) => (+a || 999) - (+b || 999));
    for (const f of fs) {
      const p = (plan[k] || {})[f] || 0, s = (spec[k] || {})[f] || 0;
      if (p !== s) out.push(`${fmtF(f)}: ${name[k]} — на плане ${p}, в спецификации ${s}`);
    }
  }
  return out;
}

/* Ручные отметки на листах (щелчок по рамке) хранятся в справочнике по имени альбома */
const markId = (P, o) => ({file: S.files[P.fi] ? S.files[P.fi].name : '', page: P.n, key: o.key, x: Math.round((o.bbox[0] + o.bbox[2]) / 2 * 10) / 10, y: Math.round((o.bbox[1] + o.bbox[3]) / 2 * 10) / 10});
async function afterAlbumLoaded() {
  let list;
  try { list = await gas('getMarks', S.album); } catch (e) { return; }
  if (!list || !list.length) return;
  let n = 0;
  for (const m of list) for (const P of S.pages) {
    if (P.n !== +m.page || !S.files[P.fi] || S.files[P.fi].name !== m.file) continue;
    if (m.v === 'add') { // добавленная вручную марка — восстанавливаем один раз на физическом листе
      if (!P.zoneCount || P.zone === 0) { if (addManualOcc(P, m.key, +m.x, +m.y, false)) n++; }
      continue;
    }
    if (String(m.key).startsWith('#start')) { if (m.key === '#start' + (P.zoneCount ? '.' + P.zone : '')) { P.numStart = +m.x || 1; n++; } continue; }
    if (String(m.key).startsWith('#order') || String(m.key).startsWith('#attach')) continue; // ниже, после остальных отметок
    for (const o of P.occ) {
      const id = markId(P, o);
      if (o.key === m.key && Math.abs(id.x - m.x) < 3 && Math.abs(id.y - m.y) < 3) { o.user = m.v; n++; }
    }
  }
  // порядок блоков и перенос ПНС/ВСП — по местам на листе (после ручных добавлений и отметок)
  const zk = P => P.zoneCount ? '.' + P.zone : '';
  const at = (P, xy, fams) => { const [x, y] = xy.split(':').map(Number); let best = -1, bd = 3; P.occ.forEach((o, i) => { if (!fams.includes(o.fam) || o.deleted) return; const id = markId(P, o); const d = Math.max(Math.abs(id.x - x), Math.abs(id.y - y)); if (d < bd) { bd = d; best = i; } }); return best; };
  for (const m of list) {
    const key = String(m.key);
    if (!key.startsWith('#order') && !key.startsWith('#attach')) continue;
    const P = S.pages.find(Q => Q.n === +m.page && S.files[Q.fi] && S.files[Q.fi].name === m.file && key.endsWith(zk(Q)) && key.replace(/^#(order|attach)/, '') === zk(Q));
    if (!P) continue;
    if (key.startsWith('#order')) {
      const ks = String(m.x).split(';').filter(Boolean).map(xy => at(P, xy, ['block'])).filter(k => k >= 0);
      if (ks.length) { P.manualOrder = ks; n++; }
    } else {
      P.attach = {};
      for (const pr of String(m.x).split(';').filter(Boolean)) {
        const [c, b] = pr.split('>');
        const ck = at(P, c, ['pns', 'vsp']), bk = at(P, b, ['block']);
        if (ck >= 0 && bk >= 0) P.attach[ck] = bk;
      }
      if (Object.keys(P.attach).length) n++; else delete P.attach;
    }
  }
  if (n) { recompute(); orderToast(`Применены ручные настройки листов: ${n}`); }
}
function marksChanged() {
  clearTimeout(APP.mt);
  APP.mt = setTimeout(async () => {
    const list = [];
    for (const P of S.pages) {
      for (const o of P.occ) {
        if (o.manual) { if (!o.deleted) list.push({...markId(P, o), key: o.raw + (o.sfx || ''), v: 'add'}); continue; }
        if (o.user) list.push({...markId(P, o), v: o.user});
      }
      const file = S.files[P.fi] ? S.files[P.fi].name : '', z = P.zoneCount ? '.' + P.zone : '';
      const xy = o => { const id = markId(P, o); return id.x + ':' + id.y; };
      if ((P.numStart || 1) !== 1) list.push({file, page: P.n, key: '#start' + z, x: P.numStart, y: 0, v: 'in'});
      if (P.manualOrder && P.manualOrder.length) list.push({file, page: P.n, key: '#order' + z, x: P.manualOrder.map(k => xy(P.occ[k])).join(';'), y: 0, v: 'in'});
      if (P.attach && Object.keys(P.attach).length) list.push({file, page: P.n, key: '#attach' + z, x: Object.entries(P.attach).map(([c, b]) => xy(P.occ[+c]) + '>' + xy(P.occ[b])).join(';'), y: 0, v: 'in'});
    }
    let who = '';
    try { who = localStorage.getItem('kzh2.who') || ''; } catch (e) { /* нет хранилища */ }
    try { await gas('saveMarks', S.album, list, who); } catch (e) { console.warn('Отметки не сохранены', e); }
  }, 800);
}

/* ================= Версии КЖ (3.4) =================
   Повторная загрузка секции сравнивается с тем, что уже в справочнике. Что не изменилось — остаётся как было
   (расположение, ПНС/ВСП/НПК, ручные правки). Изменения нового КЖ показываются списком и применяются только принятые.
   У каждой загрузки — версия: дата, кто, альбом, «что выдано», памятка и список изменений. */
const VER = {};
const posNum = p => { const n = parseInt(p, 10); return isNaN(n) ? 0 : n; };
const kitTokens = r => [r[9], r[10], r[11]].join(', ').split(',').map(x => x.trim()).filter(Boolean).sort().join('|');
const KIT_F = [[9, 'pns', 'ПНС'], [10, 'vsp', 'ВСП'], [11, 'npk', 'НПК']];
const flSort = (a, b) => { const k = f => /^\d+$/.test(f) ? +f : /кровл/i.test(f) ? 998 : 999; return k(a) - k(b) || String(a).localeCompare(String(b)); };

/* Сравнение: old — строки части секции из базы, dir — новый разбор. Возвращает список изменений с выбором по умолчанию. */
function diffSection(old, dir) {
  const ch = [];
  const mdels = (old.dels || []).map(d => ({...d, used: false}));
  const markDel = c => { // позиция, удалённая вручную, снова есть в КЖ — по умолчанию не возвращаем
    const d = mdels.find(x => !x.used && x.kind === c.k && x.floor === c.fl && (c.k === 'b' ? x.name === c.new : x.type === c.type && (x.orig === c.new || x.name === c.new)));
    if (d) { d.used = true; c.ok = false; c.delId = d.id; c.why = `удалено вручную ${fmtAt(d.at).slice(0, 10)}${d.who ? ', ' + d.who : ''}`; }
    return c;
  };
  let sameB = 0, sameI = 0;
  // ---- блоки: по этажам
  const floors = [...new Set(old.blocks.map(r => r[4]).concat(dir.blocks.map(r => r[4])))].sort(flSort);
  for (const fl of floors) {
    const O = old.blocks.filter(r => r[4] === fl).sort((a, b) => posNum(a[5]) - posNum(b[5]));
    const N = dir.blocks.filter(r => r[4] === fl).sort((a, b) => posNum(a[5]) - posNum(b[5]));
    if (!N.length) { O.forEach(o => ch.push({k: 'b', a: 'del', fl, pos: o[5], old: o[6], o, ok: false, why: 'этажа нет в новом КЖ'})); continue; }
    if (!O.length) { N.forEach(n => ch.push(markDel({k: 'b', a: 'add', fl, pos: n[5], new: n[6], n, ok: true, newFloor: true}))); continue; }
    const uo = new Set(), un = new Set(), pairs = [];
    // 1) та же марка — пары по порядку расположения
    const names = [...new Set(O.map(r => r[6]))];
    for (const nm of names) {
      const os = O.filter(r => r[6] === nm), ns = N.filter(r => r[6] === nm);
      for (let i = 0; i < Math.min(os.length, ns.length); i++) { pairs.push([os[i], ns[i]]); uo.add(os[i]); un.add(ns[i]); }
    }
    // 2) оставшиеся — изменена марка: пара по ближайшему расположению
    const ro = O.filter(r => !uo.has(r)), rn = N.filter(r => !un.has(r));
    for (const o of ro) {
      let best = null, bd = Infinity;
      for (const n of rn) { if (un.has(n)) continue; const d = Math.abs(posNum(n[5]) - posNum(o[5])); if (d < bd) { bd = d; best = n; } }
      if (best) { un.add(best); uo.add(o); const man = (o._ed || []).includes('name'); ch.push({k: 'b', a: 'mark', fl, pos: o[5], old: o[6], new: best[6], o, n: best, ok: !man, why: man ? 'наименование исправлено вручную' : ''}); }
      else ch.push({k: 'b', a: 'del', fl, pos: o[5], old: o[6], o, ok: false});
    }
    rn.filter(n => !un.has(n)).forEach(n => ch.push(markDel({k: 'b', a: 'add', fl, pos: n[5], new: n[6], n, ok: true})));
    // 3) комплектация: только если на этаже действительно другой набор ПНС/ВСП/НПК (иначе это лишь другая привязка в разборе)
    const kitO = O.map(kitTokens).join('|').split('|').filter(Boolean).sort().join('|');
    const kitN = N.map(kitTokens).join('|').split('|').filter(Boolean).sort().join('|');
    for (const [o, n] of pairs) {
      let diff = false;
      if (kitO !== kitN) for (const [i, f, t] of KIT_F) {
        if ((o[i] || '') === (n[i] || '')) continue;
        diff = true;
        const man = (o._ed || []).includes(f);
        ch.push({k: 'b', a: 'kit', fl, pos: o[5], f, ft: t, name: o[6], old: o[i] || '', new: n[i] || '', o, n, ok: !man, why: man ? t + ' исправлено вручную' : ''});
      }
      if (!diff) sameB++;
    }
  }
  // ---- доборные: по типу и этажу
  const key = r => r[4] + '\u0001' + r[5];
  const groups = [...new Set(old.items.map(key).concat(dir.items.map(key)))];
  const ti = t => { const i = ITEM_TYPES.findIndex(([, n]) => n === t); return i < 0 ? 99 : i; };
  groups.sort((a, b) => { const [ta, fa] = a.split('\u0001'), [tb, fb] = b.split('\u0001'); return ti(ta) - ti(tb) || flSort(fa, fb); });
  for (const g of groups) {
    const [type, fl] = g.split('\u0001');
    const O = old.items.filter(r => key(r) === g), N = dir.items.filter(r => key(r) === g);
    if (!N.length) { O.forEach(o => ch.push({k: 'i', a: 'del', type, fl, old: o[6], o, ok: false, why: 'нет в новом КЖ'})); continue; }
    if (!O.length) { N.forEach(n => ch.push(markDel({k: 'i', a: 'add', type, fl, new: n[6], n, ok: true}))); continue; }
    const uo = new Set(), rn = [];
    for (const n of N) {
      const o = O.find(r => !uo.has(r) && (r[6] === n[6] || (r._orig && r._orig === n[6])));
      if (o) { uo.add(o); sameI++; } else rn.push(n);
    }
    const ro = O.filter(r => !uo.has(r));
    for (let i = 0; i < Math.max(ro.length, rn.length); i++) {
      const o = ro[i], n = rn[i];
      if (o && n) { const man = (o._ed || []).includes('name'); ch.push({k: 'i', a: 'name', type, fl, old: o[6], new: n[6], o, n, ok: !man, why: man ? 'исправлено вручную' : ''}); }
      else if (o) ch.push({k: 'i', a: 'del', type, fl, old: o[6], o, ok: false});
      else ch.push(markDel({k: 'i', a: 'add', type, fl, new: n[6], n, ok: true}));
    }
  }
  return {changes: ch, sameB, sameI};
}

/* Итоговые строки части секции: старые строки + принятые изменения */
function mergeSection(old, dir, changes) {
  const st = S.settings, c1 = toLatin(st.cipher1), c2 = toLatin(st.cipher2), sec = toLatin(st.section), proj = st.project || '';
  const acc = changes.filter(c => c.ok);
  const byO = new Map();
  acc.forEach(c => { if (c.o) { if (!byO.has(c.o)) byO.set(c.o, []); byO.get(c.o).push(c); } });
  const dropEdits = {};
  const drop = (uid, f) => { if (!uid) return; (dropEdits[uid] ||= []).includes(f) || dropEdits[uid].push(f); };
  let lostItemsExpected = 0;
  const blocks = [];
  for (const o of old.blocks) {
    const cs = byO.get(o) || [];
    const r = [proj, c1, c2, sec].concat(o.slice(4, 12));
    if (cs.some(c => c.a === 'del')) { ['name', 'pns', 'vsp', 'npk'].forEach(f => drop(o[8], f)); continue; }
    for (const c of cs) {
      if (c.a === 'mark') { r[6] = c.new; r[7] = c.new ? c.new + '+' + r[8] : ''; drop(o[8], 'name'); }
      if (c.a === 'kit') { const i = KIT_F.find(x => x[1] === c.f)[0]; r[i] = c.new; drop(o[8], c.f); }
    }
    blocks.push(r);
  }
  // новые блоки: на новом этаже — как в разборе; на этаже, который уже был, — следующими номерами после имеющихся
  const next = {};
  for (const c of acc.filter(c => c.k === 'b' && c.a === 'add')) {
    const r = c.n.slice(0, 12);
    if (!c.newFloor) {
      const used = blocks.filter(b => b[4] === c.fl).map(b => posNum(b[5]));
      const p = Math.max(next[c.fl] || 0, used.length ? Math.max(...used) : 0) + 1;
      next[c.fl] = p;
      r[5] = String(p).padStart(2, '0');
      r[8] = [c1, c2, sec, c.fl, r[5]].join('.');
      r[7] = r[6] ? r[6] + '+' + r[8] : '';
      c.pos = r[5];
    }
    blocks.push(r);
  }
  const items = [];
  for (const o of old.items) {
    const cs = byO.get(o) || [];
    const edited = (o._ed || []).includes('name') && o._orig;
    if (cs.some(c => c.a === 'del')) { if (edited) lostItemsExpected++; continue; }
    const nm = cs.find(c => c.a === 'name');
    if (nm && edited) lostItemsExpected++;
    // ручную правку доборного база восстановит сама по исходному наименованию
    items.push([proj, c1, c2, sec, o[4], o[5], nm ? nm.new : edited ? o._orig : o[6]]);
  }
  acc.filter(c => c.k === 'i' && c.a === 'add').forEach(c => items.push(c.n.slice(0, 7)));
  const restoredDels = acc.filter(c => c.delId).map(c => c.delId);
  return {blocks, items, dropEdits, lostItemsExpected, restoredDels};
}

/* Окно версии КЖ: что выдано, памятка и (при повторной загрузке) список изменений с выбором */
(function () {
  const st = document.createElement('style');
  st.textContent = `#kzhDlg{z-index:230 !important}
#verDlg{position:fixed;inset:0;background:rgba(15,23,42,.35);display:none;align-items:center;justify-content:center;z-index:210;padding:16px}
#verDlg.on{display:flex}
#verDlg .box{background:#fff;border-radius:12px;max-width:760px;width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(15,23,42,.25)}
#verDlg .hd{padding:18px 22px 6px}#verDlg .hd h3{margin:0 0 4px;font-size:17px}
#verDlg .bd{padding:6px 22px;overflow:auto;flex:1}
#verDlg .ft{display:flex;gap:8px;justify-content:flex-end;align-items:center;padding:12px 22px 16px;border-top:1px solid var(--line2,#eceeeb)}
#verDlg label.fld{background:none;padding:0;border:0;display:block;font-size:13px;color:var(--muted,#68716d);margin:8px 0 3px}
#verDlg input.vi,#verDlg textarea.vi{width:100%;box-sizing:border-box;border:1px solid var(--line,#d9ddd9);border-radius:8px;padding:7px 10px;font:inherit}
#verDlg textarea.vi{min-height:54px;resize:vertical}
#verDlg .sum{background:var(--ok-weak,#e3f1e8);border-radius:8px;padding:8px 12px;margin:12px 0 6px;font-size:13.5px;line-height:1.45}
#verDlg .chh{display:flex;align-items:center;gap:8px;margin:12px 0 4px}#verDlg .chh b{font-size:14px}
#verDlg .grp{font-size:12.5px;font-weight:600;color:var(--muted,#68716d);margin:10px 0 2px;text-transform:none}
#verDlg .ch{display:flex;gap:8px;align-items:flex-start;padding:3px 4px;border-radius:6px;font-size:13.5px;line-height:1.4}
#verDlg .ch:hover{background:#f6f8f7}#verDlg .ch input{margin-top:3px}
#verDlg .ch .mono{font-family:ui-monospace,Consolas,monospace;font-size:12.5px}
#verDlg .tag{display:inline-block;font-size:11.5px;padding:0 6px;border-radius:8px;margin-right:4px}
#verDlg .t-add{background:#e3f1e8;color:#2e7d4f}#verDlg .t-del{background:#fde8e8;color:#b42318}#verDlg .t-mark,#verDlg .t-name,#verDlg .t-kit{background:#fbf0dd;color:#a66300}
#verDlg .why{color:var(--warn,#a66300);font-size:12px}
#verDlg .hint{font-size:12.5px;color:var(--muted,#68716d);margin:6px 0}
#verDlg .vlist .v{border:1px solid var(--line2,#eceeeb);border-radius:8px;padding:8px 12px;margin:8px 0}
#verDlg .vlist .v h4{margin:0;font-size:14px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
#verDlg .vlist .v .meta{font-size:12.5px;color:var(--muted,#68716d)}
#verDlg .vlist details{margin-top:4px;font-size:13px}#verDlg .vlist details li{margin:1px 0}
#verDlg .vlist .no{color:var(--muted,#68716d);text-decoration:line-through}`;
  document.head.appendChild(st);
  const d = document.createElement('div');
  d.id = 'verDlg'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true');
  d.innerHTML = '<div class="box"><div class="hd"></div><div class="bd"></div><div class="ft"></div></div>';
  document.body.appendChild(d);
})();

const CH_TAG = {add: ['t-add', 'добавлен'], del: ['t-del', 'удалён'], mark: ['t-mark', 'марка'], kit: ['t-kit', 'комплектация'], name: ['t-name', 'изменено']};
function changeText(c) {
  const m = s => `<span class="mono">${esc(s || '—')}</span>`;
  const where = c.k === 'b' ? `${esc(c.fl)} эт., поз. ${esc(c.pos || '')}` : `${esc(c.fl)} эт.`;
  const tag = CH_TAG[c.a] || ['', c.a];
  const what = c.a === 'add' ? m(c.new) : c.a === 'del' ? m(c.old)
    : c.a === 'kit' ? `${m(c.name)}: ${esc(c.ft)} ${m(c.old)} → ${m(c.new)}` : `${m(c.old)} → ${m(c.new)}`;
  return `<span class="tag ${tag[0]}">${c.k === 'i' && c.a === 'del' ? 'удалено' : c.k === 'i' && c.a === 'add' ? 'добавлено' : tag[1]}</span>${where}: ${what}`;
}
const changeGroup = c => c.k === 'b' ? `Блоки — ${c.fl === '00' ? 'этаж 00 (ниже 00)' : c.fl + ' этаж'}` : `${c.type} — ${c.fl === 'кровля' ? 'кровля' : c.fl + ' этаж'}`;

function versionDialog(o) {
  // o: {title, sub, last, diff (или null), issued, note}
  return new Promise(res => {
    const d = $('#verDlg');
    const ch = o.diff ? o.diff.changes : [];
    d.querySelector('.hd').innerHTML = `<h3>${esc(o.title)}</h3><div class="small muted">${o.sub || ''}</div>`;
    let h = `<label class="fld">Что выдано в этой версии КЖ</label><input class="vi" data-v="issued" placeholder="например: ОБ и СОБ · плиты · всё, кроме парапетов" value="${esc(o.issued || '')}">
      <label class="fld">Памятка (необязательно)</label><textarea class="vi" data-v="note" placeholder="например: выдали без плит, плиты обещали к 18.12">${esc(o.note || '')}</textarea>`;
    if (o.diff) {
      h += `<div class="sum">Без изменений: <b>${o.diff.sameB}</b> блоков и <b>${o.diff.sameI}</b> доборных — останутся как есть: расположение, ПНС/ВСП/НПК и ручные правки сохраняются.</div>`;
      if (!ch.length) h += `<p class="hint">Отличий от прошлой загрузки нет.</p>`;
      else {
        h += `<div class="chh"><b>Изменения в новом КЖ: ${ch.length}</b><button class="btn small" data-all="1">Принять все</button><button class="btn small" data-all="0">Снять все</button></div>
          <p class="hint">Отмеченное применится, неотмеченное останется как было. Удаления и правки поверх ручных исправлений по умолчанию не отмечены. Новые блоки на уже загруженном этаже получают следующие номера расположения.</p>`;
        let g = null;
        ch.forEach((c, i) => {
          const gg = changeGroup(c);
          if (gg !== g) { g = gg; h += `<div class="grp">${esc(g)}</div>`; }
          h += `<label class="ch"><input type="checkbox" data-i="${i}"${c.ok ? ' checked' : ''}><span>${changeText(c)}${c.why ? ` <span class="why">— ${esc(c.why)}</span>` : ''}</span></label>`;
        });
      }
    }
    d.querySelector('.bd').innerHTML = h;
    d.querySelector('.ft').innerHTML = (o.diff ? `<button class="btn" data-act="replace" title="Как раньше: справочник части секции полностью заменяется новым разбором; ручные правки переносятся только по совпадающему уникальному номеру" style="margin-right:auto">Заменить всё новым разбором</button>` : '') +
      `<button class="btn" data-act="cancel">Отмена</button><button class="btn primary" data-act="save">Сохранить версию</button>`;
    const val = k => d.querySelector(`[data-v="${k}"]`).value.trim();
    const done = v => { d.classList.remove('on'); d.onclick = null; document.removeEventListener('keydown', key, true); res(v); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    d.onclick = e => {
      const all = e.target.closest('[data-all]');
      if (all) { d.querySelectorAll('input[data-i]').forEach(x => { x.checked = all.dataset.all === '1'; }); return; }
      const b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'cancel') return done(null);
      d.querySelectorAll('input[data-i]').forEach(x => { ch[+x.dataset.i].ok = x.checked; });
      done({mode: b.dataset.act === 'replace' ? 'replace' : (o.diff ? 'merge' : 'first'), issued: val('issued'), note: val('note')});
    };
    document.addEventListener('keydown', key, true);
    d.classList.add('on');
    setTimeout(() => d.querySelector('[data-v="issued"]').focus(), 30);
  });
}

/* Изменения для журнала версии (без ссылок на строки) */
const changesForLog = ch => ch.slice(0, 3000).map(c => {
  const r = {k: c.k, a: c.a, fl: c.fl, ok: !!c.ok};
  if (c.pos) r.pos = c.pos; if (c.type) r.type = c.type; if (c.f) r.f = c.ft; if (c.name) r.name = c.name;
  if (c.old !== undefined) r.old = c.old; if (c.new !== undefined) r.new = c.new;
  return r;
});

/* Список версий секции */
async function showVersions() {
  const p = APP.data && APP.data.project, sec = APP.section;
  if (!p || !sec) return;
  busy(true, 'Загружаю версии КЖ…', .4);
  let list;
  try { list = await gas('getVersions', p.key, sec); } catch (e) { busy(false); await tellUser(errText(e)); return; }
  busy(false);
  const d = $('#verDlg'), ed = canEdit();
  const partName = {under: 'ниже 00', above: 'выше 00', all: 'вся секция'};
  const modeName = {first: 'первая загрузка', merge: 'догрузка с сохранением', replace: 'полная замена', before: ''};
  const render = () => {
    d.querySelector('.hd').innerHTML = `<h3>Версии КЖ — секция ${esc(sec)}</h3><div class="small muted">${esc(p.name)} · шифр ${esc(p.key)}</div>`;
    let h = '<div class="vlist">';
    if (!list.length) h += '<p class="hint">Версий пока нет. Они появятся со следующей загрузки альбома этой секции.</p>';
    for (const v of list) {
      const ch = Array.isArray(v.changes) ? v.changes : [];
      const acc = ch.filter(c => c.ok), cnt = a => acc.filter(c => c.a === a).length;
      const parts = [['add', 'добавлено'], ['del', 'удалено'], ['mark', 'изменена марка'], ['name', 'изменено доборных'], ['kit', 'комплектация']].filter(([a]) => cnt(a)).map(([a, t]) => `${t}: ${cnt(a)}`);
      h += `<div class="v"><h4>Версия ${v.n} <span class="meta">${esc(fmtAt(v.at))}${v.who ? ' · ' + esc(v.who) : ''}${partName[v.part] && v.part !== 'all' ? ' · ' + partName[v.part] : ''}${modeName[v.mode] ? ' · ' + modeName[v.mode] : ''}</span>
        ${ed ? `<button class="btn small" data-vedit="${v.id}" style="margin-left:auto">✎</button>` : ''}</h4>
        <div><b>Выдано:</b> ${v.issued ? esc(v.issued) : '<span class="muted">не указано</span>'}</div>
        ${v.note ? `<div><b>Памятка:</b> ${esc(v.note)}</div>` : ''}
        <div class="meta">Альбом «${esc(v.album || '—')}» · блоков ${v.blocks}, доборных ${v.items}${v.mode === 'merge' || v.mode === 'replace' ? ' · ' + (parts.length ? parts.join(', ') : 'изменений нет') : ''}</div>
        ${ch.length ? `<details><summary>Изменения (${ch.length}${ch.length !== acc.length ? `, принято ${acc.length}` : ''})</summary><ul>${ch.map(c => `<li class="${c.ok ? '' : 'no'}">${changeText({...c, ft: c.f})}${c.ok ? '' : ' (не принято)'}</li>`).join('')}</ul></details>` : ''}
      </div>`;
    }
    h += '</div>';
    d.querySelector('.bd').innerHTML = h;
    d.querySelector('.ft').innerHTML = '<button class="btn primary" data-act="close">Закрыть</button>';
  };
  render();
  const close = () => { d.classList.remove('on'); d.onclick = null; document.removeEventListener('keydown', key, true); };
  const key = e => { if (e.key === 'Escape' && !$('#kzhDlg').classList.contains('on')) { e.preventDefault(); close(); } };
  d.onclick = async e => {
    if (e.target.closest('[data-act="close"]')) return close();
    const b = e.target.closest('[data-vedit]'); if (!b) return;
    const v = list.find(x => String(x.id) === b.dataset.vedit); if (!v) return;
    const issued = await promptUser(`Версия ${v.n}: что выдано`, v.issued); if (issued === null) return;
    const note = await promptUser(`Версия ${v.n}: памятка`, v.note); if (note === null) return;
    try { await gas('versionNote', v.id, issued, note); v.issued = issued; v.note = note; render(); }
    catch (err) { await tellUser('Не удалось сохранить: ' + errText(err)); }
  };
  document.addEventListener('keydown', key, true);
  d.classList.add('on');
}

async function saveToDirectory() {
  if (!S.pages.length) return;
  const st = S.settings;
  const miss = [];
  if (!st.project) miss.push('«Проект»');
  if (!st.cipher1) miss.push('«Шифр проекта 1»');
  if (!st.section) miss.push('«Секция»');
  if (miss.length) { await tellUser(`Заполните ${miss.join(', ')} на вкладке «Порядок блоков» — по ним строки попадут в нужный проект и секцию.`); showTab('order'); return; }
  if (!st.cipher2 && !await askUser('Не заполнен «Шифр проекта 2». Он входит в уникальный номер блока и в шифр карточки проекта.\nСохранить без него?')) return;
  let dir;
  try { dir = collectDirectory(); } catch (e) { console.error(e); await tellUser('Не удалось собрать строки справочника: ' + errText(e)); return; }
  if (!dir.blocks.length && !dir.items.length) { await tellUser('В альбоме не найдено ни объёмных блоков, ни доборных изделий — сохранять нечего.'); return; }
  const roofN = dir.blocks.filter(r => r[4] === 'кровля').length; // номер нужен только блокам: доборные на кровле пишутся «кровля»
  if (roofN && !st.roofFloor) { // этаж кровли входит в уникальный номер — нужен номером, на латинице
    const def = defaultRoofFloor();
    await tellUser(`На кровле ${roofN} блоков.\nЗаполните «Этаж кровли (блоки)» на вкладке «Порядок блоков»${def ? ` — например, ${def}` : ''}: этот номер пойдёт в столбец «Этаж» и в уникальный номер блока. У доборных изделий кровли этаж остаётся «кровля».`);
    showTab('order'); return;
  }
  const pr = directoryProblems(dir);
  if (pr.noFloor.length) {
    await tellUser(`Сохранение остановлено: у ${pr.noFloor.length} строк не определён этаж.\n\n${listLines(pr.noFloor)}\n\nУкажите этажи этих листов на вкладке «Листы» (столбец «Этажи / отметки») или задайте «Этаж кровли» на вкладке «Порядок блоков».`);
    showTab('pages'); return;
  }
  if (pr.dup.length) {
    await tellUser(`Сохранение остановлено: уникальный номер повторяется (${pr.dup.length}).\n\n${listLines(pr.dup)}\n\nОбычно это значит, что один этаж попал на два листа. Проверьте этажи на вкладке «Листы».`);
    showTab('pages'); return;
  }
  const diffs = specDiffLines();
  // часть секции: подземная (только этаж 00), надземная (без 00) или вся — повторная загрузка заменяет только свою часть
  const fls = dir.blocks.map(r => r[4]).concat(dir.items.map(r => r[5]));
  const part = fls.length && fls.every(f => f === '00') ? 'under' : fls.some(f => f === '00') ? 'all' : 'above';
  const partName = {under: 'ниже 00 (подземная часть)', above: 'выше 00 (надземная часть)', all: 'вся секция'}[part];
  const key = projKey(toLatin(st.cipher1), toLatin(st.cipher2));
  busy(true, 'Проверяю справочник…', .2);
  let info;
  try { info = await gas('getSectionInfo', key, toLatin(st.section), part); }
  catch (e) { busy(false); await tellUser(errText(e)); return; }
  busy(false);
  const cnt = {};
  dir.items.forEach(r => { cnt[r[4]] = (cnt[r[4]] || 0) + 1; });
  let msg = `Сохранить в справочник проекта «${st.project}» (шифр ${key}), секция ${st.section}, часть: ${partName}:\n` +
    `• Справочник блоков — ${dir.blocks.length} строк\n• Справочник доборных изделий — ${dir.items.length} строк` +
    (dir.items.length ? ` (${ITEM_TYPES.filter(([, n]) => cnt[n]).map(([, n]) => n + ': ' + cnt[n]).join(', ')})` : '');
  if (info.exists && info.name && info.name !== st.project) msg += `\n\nПроект с шифром ${key} сейчас называется «${info.name}» — название будет заменено на «${st.project}».`;
  else if (!info.exists) msg += `\n\nЭто новый проект — на главной появится его карточка.`;
  if (dir.pfxDiff && dir.pfxDiff.length) msg += `\n\nШифр-секция в наименовании блоков взят из полей (${ownPrefix()}), на чертеже у ${dir.pfxDiff.length} блоков написано иначе — проверьте секцию:\n${listLines(dir.pfxDiff, 10)}`;
  if (diffs.length) msg += `\n\nРасхождения со спецификацией (в справочник не добавляются, только к сведению):\n${listLines(diffs, 10)}`;
  const fdiffs = floorDiffLines();
  if (fdiffs.length) msg += `\n\nПо этажам (спецификация по отметкам ↔ план этажа):\n${listLines(fdiffs, 10)}`;
  const existing = !!(info.blocks || info.items);
  if (existing) msg += `\n\nВ секции ${st.section} эта часть уже есть (альбом «${info.album}», ${fmtAt(info.at)}: ${info.blocks} блоков, ${info.items} изделий). Дальше покажу, чем новый КЖ отличается от загруженного: то, что не изменилось, останется как есть (расположение, ПНС/ВСП, ручные правки), добавятся новые позиции и принятые изменения.${part === 'all' ? '' : ' Другая часть секции не изменится.'}`;
  if (!await askUser(msg)) return;
  // версия КЖ (3.4): сравнение с тем, что уже в справочнике
  const secL = toLatin(st.section);
  let versions, old = null, diff = null;
  busy(true, 'Сравниваю с прошлой загрузкой…', .3);
  try {
    versions = await gas('getVersions', key, secL);
    if (existing) { old = await gas('getSectionRows', key, secL, part); diff = diffSection(old, dir); }
  } catch (e) { busy(false); await tellUser(errText(e)); return; }
  busy(false);
  const last = versions[0], vn = (last ? last.n : existing ? 1 : 0) + 1;
  const vd = await versionDialog({
    title: `Версия ${vn} КЖ — секция ${st.section}`,
    sub: esc(`${st.project} · ${partName}`) + (last ? ` · прошлая: версия ${last.n} от ${esc(fmtAt(last.at))}${last.issued ? ' — ' + esc(last.issued) : ''}` : existing ? ` · прошлая загрузка: альбом «${esc(info.album)}», ${esc(fmtAt(info.at))}` : ' · первая загрузка секции'),
    diff
  });
  if (!vd) return;
  let rows = dir, dropEdits = null, lostExp = 0, restoredDels = null;
  if (vd.mode === 'replace') {
    const eb = info.editedBlocks || [];
    let m = `Заменить часть секции полностью новым разбором?\nРасположение блоков и привязка ПНС/ВСП возьмутся из нового разбора, как раньше.`;
    if (eb.length || info.editedItems) m += `\n\nРучные правки: блоков — ${eb.length}, доборных — ${info.editedItems || 0}. Сохранятся только у блоков с тем же уникальным номером и у доборных с тем же исходным наименованием на том же этаже.` + (eb.length ? '\n' + listLines(eb.map(b => `${b.floor} эт., поз. ${b.pos}: ${b.name || '(без наименования)'}`), 10) : '');
    // удалённые вручную позиции не возвращаем и при полной замене
    const md = ((old && old.dels) || []).map(d => ({...d}));
    const skip = (k, fl, nm, tp) => { const d = md.find(x => !x.used && x.kind === k && x.floor === fl && (k === 'b' ? x.name === nm : x.type === tp && (x.orig === nm || x.name === nm))); if (d) d.used = true; return !!d; };
    const rb = dir.blocks.filter(r => !skip('b', r[4], r[6])), ri = dir.items.filter(r => !skip('i', r[5], r[6], r[4]));
    const nSkip = dir.blocks.length - rb.length + dir.items.length - ri.length;
    if (nSkip) m += `\n\nУдалённые вручную позиции (${nSkip}) не вернутся.`;
    if (!await askUser(m)) return;
    rows = {blocks: rb, items: ri};
  } else if (vd.mode === 'merge') {
    const mg = mergeSection(old, dir, diff.changes);
    rows = mg; dropEdits = mg.dropEdits; lostExp = mg.lostItemsExpected; restoredDels = mg.restoredDels.length ? mg.restoredDels : null;
    const seen = new Set(), dup = mg.blocks.filter(r => seen.has(r[8]) || !seen.add(r[8])).map(r => r[8]);
    if (dup.length) { await tellUser(`Сохранение остановлено: после объединения повторяется уникальный номер (${dup.length}).\n${listLines(dup)}`); return; }
  }
  const verLog = {issued: vd.issued, note: vd.note, mode: vd.mode, changes: diff && vd.mode === 'merge' ? changesForLog(diff.changes) : []};
  let who = '';
  try { who = localStorage.getItem('kzh2.who') || ''; } catch (e) { /* нет хранилища */ }
  if (!who) {
    who = await promptUser('Как подписать вас в справочнике (столбец «Кто загрузил»)? Например: Дарья Иванова', '');
    if (who === null) return;
    try { localStorage.setItem('kzh2.who', who); } catch (e) { /* нет хранилища */ }
  }
  busy(true, 'Сохраняю в справочник…', .6);
  let res;
  try {
    res = await gas('saveAlbum', {project: st.project, c1: toLatin(st.cipher1), c2: toLatin(st.cipher2), section: toLatin(st.section), album: S.album, who, part, blocks: rows.blocks, items: rows.items, version: verLog, dropEdits, restoredDels});
  } catch (e) { busy(false); await tellUser('Не удалось сохранить: ' + errText(e)); return; }
  busy(false);
  APP.loaded = false;
  try { APP.projects = await gas('getProjects'); APP.loaded = true; } catch (e) { /* обновится на главной */ }
  res.lostItems = Math.max(0, (res.lostItems || 0) - lostExp);
  const keptMsg = (res.keptBlocks || res.lostBlocks || res.keptItems || res.lostItems) ? `\n\nРучные правки: сохранено у ${res.keptBlocks || 0} блоков и ${res.keptItems || 0} доборных` + ((res.lostBlocks || res.lostItems) ? `; не найдено в новом разборе (правки не перенесены): блоков — ${res.lostBlocks || 0}, доборных — ${res.lostItems || 0}. Они остаются в журнале правок.` : '.') : '';
  const accN = diff && vd.mode === 'merge' ? diff.changes.filter(c => c.ok).length : 0;
  const verMsg = res.version ? `\nВерсия КЖ ${res.version}${vd.issued ? ' — ' + vd.issued : ''}${vd.mode === 'merge' ? `: без изменений ${diff.sameB} блоков и ${diff.sameI} доборных, принято изменений — ${accN} из ${diff.changes.length}` : ''}.` : '';
  if (await askUser(`Сохранено: секция ${res.section} проекта «${res.name}» (${partName}) — ${res.blocks} блоков, ${res.items} доборных изделий.${verMsg}${keptMsg}\n\nОткрыть справочник этой секции?`)) openProject(res.key, res.section);
}
$('#saveBtn').onclick = saveToDirectory;

/* ================= Старт ================= */
$('#fileInput').addEventListener('change', e => { openFiles(e.target.files); e.target.value = ''; });
const drop = $('#drop');
['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); if (t === 'drop' || e.target === drop) drop.classList.remove('over'); }));
document.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files.length) openFiles(e.dataTransfer.files); });
window.addEventListener('beforeunload', e => { if (Object.keys(S.decisions).length) { e.preventDefault(); e.returnValue = ''; } });
renderCurrent();
loadHome();

