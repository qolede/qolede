// 【追加 0.10718】0.10717 までの Excel の表示形式 (src/office-core/numfmt.ts) を凍結した (rust/kernels/src/numfmt.rs に移した前の版)。
// import の位置だけ直した。直さない。
import { XL_INDEXED } from '../../../src/office-core/common/prelude';
// 【追加 0.320】型。書式記号を切り分けた 1 つ (t が種類: lit 文字 / d 数字の置き場 / dt 日付 / el 経過時間 / fs 秒の小数 など)
interface NfTok { t: string; s?: string; c?: string; n?: number; u?: string; f?: number; plus?: boolean; min?: boolean; }
/** 書式の 1 区画 (; で区切った正・負・0・文字列のどれか) */
interface NfSection {
  toks: NfTok[]; color: string | null; cond: { op: string; v: number } | null;
  isDate: boolean; isText: boolean; isGeneral: boolean; jp: boolean; gannen: boolean; hasDigits: boolean; hasAmpm?: boolean;
  dbnum?: number;   // 【追加 0.1119】[DBNum1]〜[DBNum3] (漢数字・大字・全角数字)
  place?: boolean;  // 【追加 0.1119】[QdPlace]: 数字の置き場でも整数部を位取りにする (ODS の transliteration-style="long"。読み取りの内側だけの印)
  lo?: boolean;     // 【追加 0.3384】[QdLo]: LibreOffice の字 (大字の 0 は「零」。ODS の transliteration。読み取りの内側だけの印)
  man?: boolean;    // 【追加 0.3384】[QdMan]: 整数部を万で区切って 1 字ずつ (ODS の transliteration-style="medium"。LibreOffice の NatNum7・8)
  // analyzeNumber が足す: 数値の書式の形
  pct?: number; frac?: boolean; thousands?: boolean; scale?: number; dec?: number; dotAt?: number; expAt?: number; intEnd?: number;
}
/** analyzeNumber を通した数値の書式の区画 (数値の書式の形がそろっている) 【追加 0.364】 */
type NfNumSection = NfSection & Required<Pick<NfSection, 'pct' | 'thousands' | 'scale' | 'dec' | 'dotAt' | 'expAt' | 'intEnd'>>;
/** 日付を年月日・時分秒に分けたもの */
interface NfParts { y: number; m: number; d: number; wd: number; H: number; M: number; S: number; ms: number; t: number; }
// -------------------------------------------------------------------------------------------------
// Excel の表示形式 (数値・日付の書式記号)
//
// セルに入っているのは数値そのもの (日付も 1900 年からの通し番号) なので、
// 見た目は表示形式を解釈して作る。日本の成果品で使われる和暦 (ggge)・
// 桁区切り・[赤] の負数・「"¥"#,##0」などの通貨表記を扱う。
// -------------------------------------------------------------------------------------------------
const BUILTIN: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
  5: '"¥"#,##0;"¥"\\-#,##0', 6: '"¥"#,##0;[Red]"¥"\\-#,##0', 7: '"¥"#,##0.00;"¥"\\-#,##0.00', 8: '"¥"#,##0.00;[Red]"¥"\\-#,##0.00',
  9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'yyyy/m/d', 15: 'd-mmm-yy', 16: 'd-mmm',
  17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy/m/d h:mm',
  27: '[$-411]ge.m.d', 28: '[$-411]ggge"年"m"月"d"日"', 29: '[$-411]ggge"年"m"月"d"日"', 30: 'm/d/yy',
  31: 'yyyy"年"m"月"d"日"', 32: 'h"時"mm"分"', 33: 'h"時"mm"分"ss"秒"', 34: 'yyyy"年"m"月"', 35: 'm"月"d"日"',
  36: '[$-411]ge.m.d', 37: '#,##0;\\-#,##0', 38: '#,##0;[Red]\\-#,##0', 39: '#,##0.00;\\-#,##0.00',   // 【変更 0.953】37〜40 は日本語版の Excel の形 (負は括弧でなく「-」。38 は「桁区切りスタイル」)。0.952 までは英語版の括弧の形だった (0.952 のレビュー F-1)
  40: '#,##0.00;[Red]\\-#,##0.00', 41: '_ * #,##0_ ;_ * \\-#,##0_ ;_ * "-"_ ;_ @_ ',
  42: '_ "¥"* #,##0_ ;_ "¥"* \\-#,##0_ ;_ "¥"* "-"_ ;_ @_ ', 43: '_ * #,##0.00_ ;_ * \\-#,##0.00_ ;_ * "-"??_ ;_ @_ ',
  44: '_ "¥"* #,##0.00_ ;_ "¥"* \\-#,##0.00_ ;_ "¥"* "-"??_ ;_ @_ ', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0',
  48: '##0.0E+0', 49: '@', 50: '[$-411]ge.m.d', 51: '[$-411]ggge"年"m"月"d"日"', 52: 'yyyy"年"m"月"',
  53: 'm"月"d"日"', 54: '[$-411]ggge"年"m"月"d"日"', 55: 'yyyy"年"m"月"', 56: 'm"月"d"日"', 57: '[$-411]ge.m.d',
  58: '[$-411]ggge"年"m"月"d"日"'
};
const COLORS: Record<string, string> = {
  black: '#000000', blue: '#0000FF', cyan: '#00FFFF', green: '#00FF00', magenta: '#FF00FF', red: '#FF0000',
  white: '#FFFFFF', yellow: '#FFFF00', '黒': '#000000', '青': '#0000FF', '水': '#00FFFF', '緑': '#00FF00',
  '紫': '#FF00FF', '赤': '#FF0000', '白': '#FFFFFF', '黄': '#FFFF00'
};
// 元号 (始まりの日・年、略号)
const ERAS = [
  { t: Date.UTC(2019, 4, 1), y: 2019, n: ['R', '令', '令和'] },
  { t: Date.UTC(1989, 0, 8), y: 1989, n: ['H', '平', '平成'] },
  { t: Date.UTC(1926, 11, 25), y: 1926, n: ['S', '昭', '昭和'] },
  { t: Date.UTC(1912, 6, 30), y: 1912, n: ['T', '大', '大正'] },
  { t: Date.UTC(1868, 8, 8), y: 1868, n: ['M', '明', '明治'] }
];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const JDAY = ['日', '月', '火', '水', '木', '金', '土'];
const cache = new Map<string, NfSection[]>();

// ---- [DBNum1]〜[DBNum3] 【追加 0.1119】 ----
// Excel (日本語) の見え方に合わせる: G/標準 は位取り (1234 → 千二百三十四・壱阡弐百参拾四・千２百３十４)、
// 数字の置き場 (0・#) は 1 字ずつの置き換え (1,234 → 一,二三四・壱,弐参四・１,２３４)。
// 日付は年 (yyyy・yy) を 1 字ずつ、ほかの欄 (月・日・時・分・元号の年) を位取りにする。
const DB_DIGITS = ['〇一二三四五六七八九', '〇壱弐参四伍六七八九', '０１２３４５６７８９'];
const DB_SMALL = [['', '十', '百', '千'], ['', '拾', '百', '阡'], ['', '十', '百', '千']];
const DB_BIG = [['', '万', '億', '兆', '京'], ['', '萬', '億', '兆', '京'], ['', '万', '億', '兆', '京']];
/** 数字を 1 字ずつ置き換える (数字でない字はそのまま)。k = 4 は LibreOffice の大字 (0 が零) */
function dbDigits(s: string, k: number) {
  const D = k === 4 ? '零' + DB_DIGITS[1].slice(1) : DB_DIGITS[k - 1];
  return s.replace(/[0-9]/g, c => D[c.charCodeAt(0) - 48]);
}
/** 0 以上の整数の文字列 (数字だけ) を位取りで書く。lo: LibreOffice の long の書き方 (十・百の前の 1 は省き、千の前は書く。【追加 0.3384】) */
function dbPlace(int: string, k: number, lo = false) {
  const D = DB_DIGITS[k - 1], sm = DB_SMALL[k - 1], bg = DB_BIG[k - 1];
  const ds = int.replace(/^0+(?=\d)/, '');
  if (/^0*$/.test(ds)) return D[0];
  if (ds.length > 20) return dbDigits(ds, k);   // 京を超える桁は位取りにしない
  let out = '';
  for (let g = Math.ceil(ds.length / 4) - 1; g >= 0; g--) {
    const end = ds.length - g * 4, grp = ds.slice(Math.max(0, end - 4), end);
    let part = '';
    for (let i = 0; i < grp.length; i++) {
      const d = grp.charCodeAt(i) - 48, pos = grp.length - 1 - i;
      if (!d) continue;
      // 十・百・千の前の「一」は漢数字・全角では省き、大字では書く (Excel と同じ)
      part += (d === 1 && pos > 0 && (lo ? pos < 3 : k !== 2) ? '' : D[d]) + sm[pos];
    }
    if (part) out += part + bg[g];
  }
  return out;
}
/** 【追加 0.3384】万で区切って 1 字ずつ (12345 → 一万二三四五、10010 → 一万一〇。LibreOffice の NatNum7・8) */
function dbMan(int: string, k: number) {
  const ds = int.replace(/^0+(?=\d)/, '');
  if (ds.length > 20) return dbDigits(ds, k);
  const bg = DB_BIG[k - 1];
  let out = '';
  for (let g = Math.ceil(ds.length / 4) - 1; g >= 0; g--) {
    const end = ds.length - g * 4, grp = ds.slice(Math.max(0, end - 4), end).replace(/^0+/, '');
    if (grp) out += dbDigits(grp, k) + bg[g];
  }
  return out || DB_DIGITS[k - 1][0];
}
/** G/標準 の結果 (-1234.5・1.2E+20 など) を位取りにする。小数・指数は 1 字ずつ */
function dbGeneral(s: string, k: number) {
  const m = /^(-?)(\d+)(.*)$/.exec(s);
  if (!m || /E/i.test(m[3])) return dbDigits(s, k);
  return m[1] + dbPlace(m[2], k) + dbDigits(m[3], k);
}
/** 書式の文字 (lit) を守って、数字を置き換える */
function dbNumberText(sec: NfSection, make: (s: NfSection) => string) {
  const lits: string[] = [];
  const toks = sec.toks.map(t => t.t === 'lit' ? { ...t, s: String.fromCharCode(0xE000 + lits.push(t.s || '') - 1) } : t);
  const raw = make({ ...sec, toks });
  // 位取り: 最初の数字の並び (桁区切りを除く) を整数部として位取りにし、残りは 1 字ずつ
  const k = sec.lo && sec.dbnum === 2 ? 4 : sec.dbnum!;   // 【追加 0.3384】LibreOffice の大字は 0 を「零」と書く
  let out = sec.place ? dbDigits(raw.replace(/\d[\d,]*/, x => dbPlace(x.replaceAll(',', ''), sec.dbnum!, true)), k)   // 【変更 0.3384】LibreOffice の書き方
    : sec.man ? dbDigits(raw.replace(/\d[\d,]*/, x => dbMan(x.replaceAll(',', ''), sec.dbnum!)), k) : dbDigits(raw, k);
  if (k === 4) out = out.replaceAll('〇', '零');
  return out.replace(/[\uE000-\uF8FF]/g, c => lits[c.charCodeAt(0) - 0xE000] ?? c);
}

// 表示形式を「;」で区分に分ける (引用符と [ ] の中の「;」は区切りにしない)
function splitSections(code: string) {
  const out: string[] = [];
  let cur = '', q = false, br = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (q) { cur += c; if (c === '"') q = false; continue; }
    if (c === '"') { q = true; cur += c; continue; }
    if (c === '\\' && i + 1 < code.length) { cur += c + code[++i]; continue; }
    if (br) { cur += c; if (c === ']') br = false; continue; }
    if (c === '[') { br = true; cur += c; continue; }
    if (c === ';') { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

// 表示形式の区分 1 つを読み、字の並び (数字の桁・日付の要素・文字・色・条件など) にする
function parseSection(s: string) {
  // 【追加 0.1391】Windows の「長い日付」「時刻」を使う書式 ([$-F800]・[$-x-sysdate]・[$-F400]・[$-x-systime])。Excel は後ろの
  // 英語の形 (dddd, mmmm dd, yyyy・h:mm:ss AM/PM) を使わず、Windows の設定の形で出す。日本の Windows の既定の形にする
  // (作者の PC の Excel 16 で 1900年1月1日日曜日・0:00:00。21 回目のレビューの R6)
  const sys = /\[\$-(F800|x-sysdate)\]/i.test(s) ? '[$-411]yyyy"年"m"月"d"日"dddd' : /\[\$-(F400|x-systime)\]/i.test(s) ? 'h:mm:ss' : '';
  if (sys) s = (s.match(/\[[^\]$]*\]/g) || []).filter(b => !/^\[(h+|m+|s+)\]$/i.test(b)).join('') + sys;   // 色・条件の [..] は残す
  const sec: NfSection = { toks: [], color: null, cond: null, isDate: false, isText: false, isGeneral: false,
    jp: false, gannen: false, hasDigits: false };
  const T = sec.toks;
  const lit = (x: string) => {
    const last = T[T.length - 1];
    if (last && last.t === 'lit') last.s += x; else T.push({ t: 'lit', s: x });
  };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '"') {
      const j = s.indexOf('"', i + 1);
      lit(j < 0 ? s.slice(i + 1) : s.slice(i + 1, j));
      i = j < 0 ? s.length : j + 1;
      continue;
    }
    if (c === '\\') { lit(s[i + 1] || ''); i += 2; continue; }
    if (c === '_') { lit(' '); i += 2; continue; }      // 次の文字の幅の空き
    if (c === '*') { i += 2; continue; }                // 繰り返しで埋める (省く)
    if (c === '[') {
      const j = s.indexOf(']', i);
      const body = j < 0 ? s.slice(i + 1) : s.slice(i + 1, j);
      i = j < 0 ? s.length : j + 1;
      let m;
      if (COLORS[body.toLowerCase()] || COLORS[body]) sec.color = COLORS[body.toLowerCase()] || COLORS[body];
      else if ((m = /^color\s*(\d+)$/i.exec(body))) sec.color = XL_INDEXED[Math.min(63, Number(m[1]) + 7)] || null;
      else if ((m = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+(?:E[+-]?\d+)?)$/i.exec(body))) sec.cond = { op: m[1], v: Number(m[2]) };
      else if ((m = /^DBNum([123])$/i.exec(body))) sec.dbnum = Number(m[1]);
      else if (body === 'QdPlace') sec.place = true;
      else if (body === 'QdMan') sec.man = true;
      else if (body === 'QdLo') sec.lo = true;
      else if (/^(h+|m+|s+)$/i.test(body)) { T.push({ t: 'el', u: body[0].toLowerCase(), n: body.length }); sec.isDate = true; }
      else if (body[0] === '$') {
        const dash = body.indexOf('-');
        const sym = dash < 0 ? body.slice(1) : body.slice(1, dash);
        if (sym) lit(sym);
        const loc = dash < 0 ? '' : body.slice(dash + 1);
        if (/411|ja-JP/i.test(loc)) sec.jp = true;
        if (/gannen/i.test(loc)) { sec.jp = true; sec.gannen = true; }
      }
      continue;
    }
    if (/^general/i.test(s.slice(i, i + 7))) { T.push({ t: 'gen' }); sec.isGeneral = true; i += 7; continue; }
    if (s.slice(i, i + 4) === 'G/標準') { T.push({ t: 'gen' }); sec.isGeneral = true; i += 4; continue; }
    if (/^am\/pm/i.test(s.slice(i, i + 5))) { T.push({ t: 'ampm', f: 2 }); sec.isDate = true; i += 5; continue; }
    if (/^a\/p/i.test(s.slice(i, i + 3))) { T.push({ t: 'ampm', f: 1 }); sec.isDate = true; i += 3; continue; }
    // 【追加 0.3384】午前/午後 (日本語の Excel の書式記号。ODS の日本語の am-pm もこれにする)
    if (s.slice(i, i + 5) === '午前/午後') { T.push({ t: 'ampm', f: 3 }); sec.isDate = true; i += 5; continue; }
    if (c === '0' || c === '#' || c === '?') { T.push({ t: 'd', c }); sec.hasDigits = true; i++; continue; }
    if (c === '.') { T.push({ t: 'dot' }); i++; continue; }
    if (c === ',') { T.push({ t: 'comma' }); i++; continue; }
    if (c === '%') { T.push({ t: 'pct' }); i++; continue; }
    if (c === '@') { T.push({ t: 'at' }); sec.isText = true; i++; continue; }
    if ((c === 'E' || c === 'e') && (s[i + 1] === '+' || s[i + 1] === '-') && sec.hasDigits) {
      T.push({ t: 'exp', plus: s[i + 1] === '+' });
      i += 2;
      continue;
    }
    if (c === '/' ) { T.push({ t: 'slash' }); i++; continue; }
    const lc = c.toLowerCase();
    if ('ymdhsgeabr'.includes(lc) && !(lc === 'b' && !/^b{2,4}/i.test(s.slice(i)))) {
      let j = i;
      while (j < s.length && s[j].toLowerCase() === lc) j++;
      T.push({ t: 'dt', c: lc === 'b' ? 'y' : lc, n: j - i });
      sec.isDate = true;
      i = j;
      continue;
    }
    lit(c);
    i++;
  }
  if (sec.isDate) {
    // m は前が時、後ろが秒なら「分」
    const dts = T.filter(t => t.t === 'dt' || t.t === 'el');
    dts.forEach((t, k) => {
      if (t.t !== 'dt' || t.c !== 'm' || (t.n || 0) > 2) return;
      const prev = dts[k - 1], next = dts[k + 1];
      if ((prev && (prev.c === 'h' || (prev.t === 'el' && prev.u === 'h'))) || (next && (next.c === 's' || (next.t === 'el' && next.u === 's')))) t.min = true;
    });
    sec.hasAmpm = T.some(t => t.t === 'ampm');
    // 秒の小数 (ss.0)
    for (let k = 0; k < T.length - 1; k++) {
      if (T[k].t === 'dot' && k > 0 && (T[k - 1].c === 's' || T[k - 1].u === 's')) {
        let n = 0;
        while (T[k + 1 + n] && T[k + 1 + n].t === 'd' && T[k + 1 + n].c === '0') n++;
        if (n) { T.splice(k, n + 1, { t: 'fs', n }); }
      }
    }
  } else {
    analyzeNumber(sec);
  }
  return sec;
}

// 数値の書式: 整数部・小数部・指数部・分数を見分けておく
function analyzeNumber(sec: NfSection) {
  const T = sec.toks;
  sec.pct = T.filter(t => t.t === 'pct').length;
  const di = T.findIndex(t => t.t === 'dot');
  const ei = T.findIndex(t => t.t === 'exp');
  const si = T.findIndex(t => t.t === 'slash');
  const digitIdx = T.map((t, i) => t.t === 'd' ? i : -1).filter(i => i >= 0);
  // 【修正 0.209】分母を数字で決めた分数 (# ?/8、?/16 など) も分数として扱う
  sec.frac = si >= 0 && digitIdx.some(i => i < si) &&
    (digitIdx.some(i => i > si) || !!(T[si + 1] && T[si + 1].t === 'lit' && /^\d/.test(T[si + 1].s || '')));
  const intEnd = di >= 0 ? di : (ei >= 0 ? ei : T.length);
  // 桁区切り: 整数部の数字の間にあるカンマ
  const intDigits = digitIdx.filter(i => i < intEnd);
  const firstD = intDigits.length ? intDigits[0] : -1, lastD = intDigits.length ? intDigits[intDigits.length - 1] : -1;
  sec.thousands = T.some((t, i) => t.t === 'comma' && i > firstD && i < lastD);
  // 【追加 0.1391】数字の置き場より前のカンマは、そのまま「,」として出す (Excel と同じ。\#,##0 の 1 は「#,1」)。0.1371 までは落とした
  // (作者の PC の Excel 16 で確かめた。21 回目のレビューの R8)
  if (digitIdx.length) for (let i = 0; i < digitIdx[0]; i++) if (T[i].t === 'comma') T[i] = { t: 'lit', s: ',' };
  // 末尾のカンマは千で割る
  let scale = 0;
  const lastDigit = digitIdx.length ? digitIdx[digitIdx.length - 1] : -1;
  const scaleFrom = sec.frac || ei >= 0 ? -1 : (di >= 0 ? Math.max(lastDigit, di) : lastD);
  if (scaleFrom >= 0) for (let i = scaleFrom + 1; i < T.length && T[i].t === 'comma'; i++) scale++;
  // 【追加 0.700】小数点のすぐ前のカンマ (0,.0 など) も千で割る (Excel の決まり)。0.680 までは数えず、1234000 を 1234000.0 と出していた (0.653 のレビューの未確定の候補)
  if (!sec.frac && ei < 0 && di > 0) for (let i = di - 1; i > lastD && T[i].t === 'comma'; i--) scale++;
  sec.scale = scale;
  sec.dec = di >= 0 ? digitIdx.filter(i => i > di && (ei < 0 || i < ei)).length : 0;
  sec.dotAt = di;
  sec.expAt = ei;
  sec.intEnd = intEnd;
}

// 表示形式を区分 (最大 4 つ) の並びにして覚えておく (同じ形式は読み直さない)
function compile(code: string) {
  let c = cache.get(code);
  if (!c) {
    c = splitSections(code).slice(0, 4).map(parseSection);
    cache.set(code, c);
  }
  return c;
}

function codeFor(id: number, custom: Map<number, string> | null | undefined) {
  const own = custom ? custom.get(id) : undefined;
  if (own !== undefined) return own;
  return BUILTIN[id] !== undefined ? BUILTIN[id] : 'General';
}
function isDateCode(code: string) {
  const secs = compile(code || 'General');
  return secs[0]?.isDate;
}

// General: 列の幅に収まる範囲で、有効桁 15 桁まで
function general(v: number, width?: number) {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  const a = Math.abs(v);
  const maxLen = Math.max(11, Math.min(17, width || 11));
  if (a >= 1e11 || a < 1e-9) return expo(v, 5);
  if (Number.isInteger(v) && String(v).length <= maxLen) return String(v);
  for (let p = 15; p >= 1; p--) {
    let s = String(Number(v.toPrecision(p)));
    if (/e/i.test(s)) return expo(v, 5);
    if (s.length <= maxLen) return s;
  }
  return expo(v, 5);
}
// 指数の形 (1.23E+05) の文字にする。仮数の末尾の 0 は落とし、指数は 2 桁以上
function expo(v: number, d: number) {
  let s = v.toExponential(d);   // 1.23457e+11
  let [m, e] = s.split('e');
  if (m.includes('.')) m = m.replace(/0+$/, '').replace(/\.$/, '');
  const en = Number(e);
  return m + 'E' + (en < 0 ? '-' : '+') + String(Math.abs(en)).padStart(2, '0');
}

// 値に使う区分を選ぶ: 条件付きならその条件で、無ければ正・負・0 の順の区分 (負は符号を外して使う)
function pickSection(all: NfSection[], v: number) {
  // 【追加 0.1391】文字の区分 (@ だけの区分。yyyy/m/d;@ の 2 つ目など) は数に使わない (Excel と同じ。yyyy/m/d;@ の -1 は日付の区分で「#」)
  const nums = all.filter(s => !(s.isText && !s.hasDigits && !s.isDate));
  const secs = nums.length ? nums : all;
  const n = secs.length;
  if (secs.some(s => s.cond)) {
    for (let i = 0; i < Math.min(2, n); i++) {
      const c = secs[i].cond;
      if (c && test(c, v)) return { sec: secs[i], abs: c.op.startsWith('<') && c.v <= 0 };
      if (!c && i === 0) return { sec: secs[0], abs: false };
    }
    // 【変更 0.1391】条件に当たらず残りの区分で出すときは、負の数に「-」を付ける (Excel と同じ。[>=1000]#,##0;0.00 の -1 は「-1.00」)。
    // 0.1371 までは符号を落とし「1.00」と出した (作者の PC の Excel 16 で確かめた。21 回目のレビューの R3)
    const s = secs[Math.min(2, n - 1)];
    return { sec: s, abs: false };
  }
  if (n === 1 || v > 0) return { sec: secs[0], abs: false };
  if (v < 0) return { sec: secs[1] || secs[0], abs: n >= 2 };
  return { sec: n >= 3 ? secs[2] : secs[0], abs: false };
}
// 区分の条件 ([>=100] など) に値が合うか
function test(c: { op: string; v: number }, v: number) {
  switch (c.op) {
    case '<': return v < c.v; case '<=': return v <= c.v; case '>': return v > c.v;
    case '>=': return v >= c.v; case '=': return v === c.v; case '<>': return v !== c.v;
  }
  return false;
}

// ---- 数値 ----------------------------------------------------------------------------------
function fmtNumber(v: number, sec: NfNumSection, abs: boolean, width?: number) {
  const T = sec.toks;
  if (!sec.hasDigits) {
    // 数字の置き場の無い書式 ("-" だけ等)
    let out = '';
    for (const t of T) if (t.t === 'lit') out += t.s; else if (t.t === 'gen') out += general(abs ? Math.abs(v) : v, width);
    return (v < 0 && !abs ? '-' : '') + out;
  }
  let x = v * 100 ** sec.pct / 1000 ** sec.scale;
  const neg = x < 0 && !abs;
  x = Math.abs(x);
  if (sec.frac) { const fr = fmtFraction(x, sec); return (neg && !fr.zero ? '-' : '') + fr.text; }
  let expPart = null;
  if (sec.expAt >= 0) {
    const intPh = T.slice(0, sec.dotAt >= 0 ? sec.dotAt : sec.expAt).filter(t => t.t === 'd').length || 1;
    let e = x === 0 ? 0 : Math.floor(Math.log10(x));
    if (intPh > 1) e = Math.floor(e / intPh) * intPh; else e = e - (intPh - 1);
    let m = x === 0 ? 0 : x / 10 ** e;
    // 丸めで 10 になったら繰り上げる
    // 【修正 0.952】工学表記 (##0.0E+0) では指数を intPh ずつ動かす。0.951 までは 1 つだけ動かし、999960 が 100.0E+4 になった (Excel は 1.0E+6)
    // 【変更 0.1391】繰り上がりは、後で数字にするときと同じ 15 桁の十進の丸めで見る (0.95 を 0E+0 で「10E-1」と出していた。Excel は 1E+0)
    const rd = (n: number, k: number) => { const [a1, b1 = '0'] = String(Number(n.toPrecision(15))).split('e'); const sh = Math.round(Number(a1 + 'e' + (Number(b1) + k))); return Number(sh + 'e' + -k); };
    if (rd(m, Math.min(20, sec.dec)) >= 10 ** intPh) {
      if (intPh > 1) { m /= 10 ** intPh; e += intPh; } else { m /= 10; e += 1; }
    }
    x = m;
    expPart = e;
  }
  // 【修正 0.209】丸めは 15 桁の十進の値で行う (Excel と同じ)。toFixed は 2 進の値で丸めるので、
  // 1.005 が 1.00、2.675 が 2.67 になっていた (Excel は 1.01・2.68)。
  const dd = Math.min(20, sec.dec);
  // 数 n の小数点を k 桁ずらす (指数の字で計算し、2 進の誤差を足さない)
  const shift = (n: number, k: number) => { const [mm, ee = '0'] = String(n).split('e'); return Number(mm + 'e' + (Number(ee) + k)); };
  let s;
  // 【変更 0.968】数字は有効数字 15 桁までを出し、その先は 0 にする (Excel と同じ)。0.967 までは toFixed・BigInt で 2 進の値を
  // そのまま十進にしたので、12345678901234568 (Excel は 12345678901234600)・0.0000000000 の 20 桁で 1234.56780000000003383320
  // (Excel は 1234.56780000000000000000) のように、Excel に無い数字が出た (0.967 のレビューの F-1)
  const rr = x < 1e15 ? shift(Math.round(shift(Number(x.toPrecision(15)), dd)), -dd) : x;
  s = fixed15(Number.isFinite(rr) ? rr : x, dd);
  let [ip, fp] = s.split('.');
  fp = fp || '';
  if (ip === '0') ip = '';
  // 整数部
  const intToks: NfTok[] = [];
  for (let i = 0; i < sec.intEnd; i++) intToks.push(T[i]);
  const intOut = fillInt(intToks, ip, sec.thousands);
  // 小数部
  let decOut = '';
  if (sec.dotAt >= 0) {
    const end = sec.expAt >= 0 ? sec.expAt : T.length;
    const decToks = T.slice(sec.dotAt + 1, end);
    // 末尾の # に当たる 0 は出さない
    const ph = decToks.filter(t => t.t === 'd');
    let keep = fp.length;
    for (let k = ph.length - 1; k >= 0 && keep > 0; k--) {
      if (ph[k].c === '0') break;
      if (fp[k] === '0') keep = k; else break;
    }
    let di = 0;
    decOut = '.';
    for (const t of decToks) {
      if (t.t === 'd') {
        if (di < keep) decOut += fp[di];
        else if (t.c === '0') decOut += '0';
        else if (t.c === '?') decOut += ' ';
        di++;
      } else if (t.t === 'lit') decOut += t.s;
      else if (t.t === 'pct') decOut += '%';
    }
  }
  let out = intOut + decOut;
  if (expPart !== null) {
    const et = T[sec.expAt];
    const after = T.slice(sec.expAt + 1);
    const nz = after.filter(t => t.t === 'd' && t.c === '0').length || 1;
    out += 'E' + (expPart < 0 ? '-' : (et.plus ? '+' : '')) + String(Math.abs(expPart)).padStart(nz, '0');
    for (const t of after) if (t.t === 'lit') out += t.s; else if (t.t === 'pct') out += '%';
  } else if (sec.dotAt < 0) {
    // 小数点の無い書式で、整数部の後ろにある記号 (% や文字)
    for (let i = sec.intEnd; i < T.length; i++) {
      const t = T[i];
      if (t.t === 'lit') out += t.s; else if (t.t === 'pct') out += '%';
    }
  }
  // 【変更 0.1391】四捨五入して 0 になる負の数には符号を付けない (Excel と同じ。-0.001 を 0.00 で「0.00」、-0.4 を 0 で「0」)。
  // 0.1262 で「Excel は -0.00 と出す」として符号を付けたが、作者の PC の Excel 16 で 31 の書式 × 5 つの値を確かめると、どれも符号が
  // 無かった (21 回目のレビューの R2。作者の決定「Excel に合わせる」はそのまま、前提の誤りを直した)
  return (neg && /[1-9]/.test(s) ? '-' : '') + out;
}
// 【追加 0.968】有効数字 15 桁の十進の文字にし、小数点の下を dd 桁にする (15 桁より後ろは 0。toFixed と違い 2 進の端数を出さない)
function fixed15(n: number, dd: number) {
  if (!(n > 0) || !Number.isFinite(n)) return (0).toFixed(dd);
  const [mm, ee] = n.toExponential(14).split('e');
  const digs = mm.replace('.', '');
  const il = Number(ee) + 1;   // 整数部の桁数 (0 以下なら 1 より小さい)
  let ip: string, fp: string;
  if (il <= 0) { ip = '0'; fp = '0'.repeat(-il) + digs; }
  else if (il >= digs.length) { ip = digs + '0'.repeat(il - digs.length); fp = ''; }
  else { ip = digs.slice(0, il); fp = digs.slice(il); }
  fp = fp.padEnd(dd, '0').slice(0, dd);
  return dd > 0 ? ip + '.' + fp : ip;
}
// 整数部の置き場 (0 # ?) に右から数字を詰める。間の文字 (〒の 000-0000 など) も残す。
function fillInt(toks: NfTok[], digits: string, thousands: boolean) {
  const ph = toks.filter(t => t.t === 'd');
  if (thousands) {
    // 桁区切りがある書式は、数字を区切ってから先頭の置き場へまとめて置く
    const minDigits = (() => {
      let n = 0;
      for (const t of ph.toReversed()) { if (t.c === '#') break; n++; }
      return n;
    })();
    let d = digits.padStart(minDigits, '0');
    d = d.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    let out = '', placed = false;
    for (const t of toks) {
      if (t.t === 'd' || t.t === 'comma') { if (!placed) { out += d; placed = true; } }
      else if (t.t === 'lit') out += t.s;
      else if (t.t === 'pct') out += '%';
      else if (t.t === 'gen') out += d;
    }
    return out;
  }
  // 【追加 0.1391】整数部に置き場が無い書式 (.0・.00) でも、整数の数字は出す (Excel と同じ。12.345 を .0 で「12.3」)。0.1371 までは
  // 整数の数字を落として「.3」と出した (作者の PC の Excel 16 で確かめた。21 回目のレビューの R1)
  if (!ph.length) {
    let out = '';
    for (const t of toks) if (t.t === 'lit') out += t.s; else if (t.t === 'pct') out += '%';
    return out + digits;
  }
  let di = digits.length - 1;
  const parts: string[] = [];
  let seen = 0;
  for (let k = toks.length - 1; k >= 0; k--) {
    const t = toks[k];
    if (t.t === 'd') {
      seen++;
      let ch;
      if (di >= 0) ch = digits[di--];
      else ch = t.c === '0' ? '0' : (t.c === '?' ? ' ' : '');
      if (seen === ph.length && di >= 0) { ch = digits.slice(0, di + 1) + ch; di = -1; }
      parts.push(ch);
    } else if (t.t === 'lit') parts.push(t.s || '');
    else if (t.t === 'pct') parts.push('%');
  }
  return parts.reverse().join('');
}
// 分数の形 (# ?/? ・ ?/8 など) の文字にする。分母の桁数の上限か固定の分母で、いちばん近い分数を求める
function fmtFraction(x: number, sec: NfSection) {
  const T = sec.toks;
  const si = T.findIndex(t => t.t === 'slash');
  // 分母の桁数 (?/?? なら 99 まで) か、固定の分母 (?/8)
  const denToks: NfTok[] = [];
  let denEnd = si + 1;
  for (; denEnd < T.length && T[denEnd].t === 'd'; denEnd++) denToks.push(T[denEnd]);
  let fixedDen = null;
  // 【修正 0.769】固定の分母は斜線の後ろの数字を、0 の置き場もつないで読む。?/10・?/100 は「1」と「0 の置き場」に切り分けられるので、
  // 0.766 までは分母を 1 と読み、小数部が消えた (0.720 のレビューの XLS 固定分母の 0)。分母の後ろの文字 (単位など) は suffix に残す
  let suffix = '';
  if (!denToks.length) {
    let ds = '';
    for (; denEnd < T.length; denEnd++) {
      const t = T[denEnd];
      if (t.t === 'lit') {
        const mm = /^(\s*)(\d*)([\s\S]*)$/.exec(t.s || '')!;
        if (!ds && !mm[2] && !mm[3]) continue;   // 斜線の後ろの空白だけ
        ds += mm[2];
        if (mm[3]) { suffix += mm[3]; denEnd++; break; }
      } else if (t.t === 'd' && t.c === '0' && ds) ds += '0';
      else break;
    }
    if (ds) fixedDen = Number(ds);
  }
  // 【追加 0.769】書式の前後の文字 ("約"# ?/? "mm" など)。0.766 までは数だけを出し、前置の文字や単位が消えた (0.740 のレビューの分数書式の単位文字)
  let prefix = '';
  for (let i = 0; i < T.length && T[i].t !== 'd'; i++) if (T[i].t === 'lit') prefix += T[i].s || '';
  for (let i = denEnd; i < T.length; i++) { const t = T[i]; if (t.t === 'lit') suffix += t.s || ''; else if (t.t === 'pct') suffix += '%'; }
  // 整数部の置き場があるか (# ?/? の # の部分)
  let numStart = si - 1;
  while (numStart >= 0 && T[numStart].t === 'd') numStart--;
  const hasInt = T.slice(0, numStart + 1).some(t => t.t === 'd');
  let ip = hasInt ? Math.floor(x) : 0;
  let f = x - ip;
  let nmr, den;
  // 【変更 0.1391】固定の分母は 15 桁の十進の値で丸める (2.675 を # ??/100 で 2 68/100。Excel と同じ。0.1371 までは 2 67/100)
  if (fixedDen) { den = fixedDen; nmr = Math.round(Number((Number(f.toPrecision(15)) * den).toPrecision(15))); }
  else {
    // 【修正 0.185】分母の桁は 4 桁までにする (それより多いと 1 つのセルに何秒もかかった)
    const maxDen = 10 ** Math.min(4, Math.max(1, denToks.length)) - 1;
    [nmr, den] = bestFrac(f, maxDen);
  }
  // 【変更 0.700】分子と分母が同じになったときの繰り上げは、整数部の置き場があるときだけ。無ければ 1/1・8/8 のまま (仮分数)。
  // 0.680 までは置き場が無くても繰り上げて、1 や 0.999 を ?/? で 0 と出していた (0.653 のレビューの X54)
  if (hasInt && nmr === den && den > 0) { ip += 1; nmr = 0; }
  // 【変更 0.1391】分子・分母の置き場の幅をそろえる (Excel と同じ。? は空白、0 は 0 で埋める。分母は後ろを埋める)。分数が 0 の
  // ときは、整数の後ろを分数の幅だけ空白にする。作者の PC の Excel 16 で # ??/?? の 0.5 が「  1/2 」、0 が「0      」、??/?? の 0 が
  // 「 0/1 」と確かめた。0.1371 までは空白を付けず、桁がそろわなかった (0.967 の N-4 の見直し。21 回目のレビューの R7)
  const numToks = T.slice(numStart + 1, si).filter(t => t.t === 'd');
  const denW = fixedDen ? String(fixedDen).length : denToks.length;
  const fill = (str: string, toks: NfTok[], left: boolean) => {
    const extra = toks.slice(0, Math.max(0, toks.length - str.length));
    const pad = extra.map(t => t.c === '?' ? ' ' : t.c === '0' ? '0' : '').join('');
    return left ? pad + str : str + pad;
  };
  let sep = '';
  if (hasInt) { let k = numStart; while (k >= 0 && T[k].t !== 'd') { if (T[k].t === 'lit') sep = (T[k].s || '') + sep; k--; } }
  if (hasInt && !sep) sep = ' ';
  // 【変更 0.968】整数部の置き場に 0 があれば (0 ?/?)、整数部が 0 でも「0」を出す (Excel は 0.5 を 0 1/2)。0.967 までは # と同じに
  // 「1/2」と出した (0.967 のレビューの F-2)
  const zeroInt = hasInt && T.slice(0, numStart + 1).some(t => t.t === 'd' && t.c === '0');
  // 整数部のある分数は、0 に丸まった負の数でも「-0」と符号を付ける (Excel と同じ。整数部の無い ?/? は「0/1」で符号なし)
  if (hasInt && nmr === 0) return { text: prefix + String(ip) + ' '.repeat(sep.length + numToks.length + 1 + denW) + suffix, zero: false };
  // 【変更 0.1281】整数部の置き場が無い分数 (?/?・?/4) で分子が 0 のときは、Excel と同じく「0/1」「0/4」と出す (作者の PC の Excel で
  // 確かめた)。0.1280 までは「0」と出した (0.967 のレビューの N-2 の見直し、16 回目のレビュー)
  const intTxt = hasInt ? (ip || zeroInt ? String(ip) : '') + sep : '';
  const denTxt = fixedDen ? String(den) : fill(String(den), denToks, false);
  return { text: prefix + intTxt + fill(String(nmr), numToks, true) + '/' + denTxt + suffix, zero: !hasInt && nmr === 0 };
}
// 【変更 0.1391】Excel と同じく連分数の近似分数 (途中の分数は使わない) で、分母の上限を超えない最後のものを選ぶ。0.1371 までは分母を 1 から
// 順に試していちばん近いものを選び、1.23456 を ?/? で 11/9 と出した (Excel は 5/4、123.456 は 247/2。作者の PC の Excel 16 で確かめた)
function bestFrac(x: number, maxDen: number): [number, number] {
  let p2 = 0, p1 = 1, q2 = 1, q1 = 0, b = x, p = 0, q = 1;
  for (let k = 0; k < 64 && q1 <= maxDen; k++) {
    const a = Math.floor(b);
    p = a * p1 + p2; q = a * q1 + q2;
    if (q > maxDen) break;
    p2 = p1; p1 = p; q2 = q1; q1 = q;
    if (b - a < 5e-8) break;
    b = 1 / (b - a);
  }
  return q1 > 0 ? [p1, q1] : [Math.round(x), 1];
}

// ---- 日付・時刻 -----------------------------------------------------------------------------
function parts(v: number, date1904: boolean | undefined): NfParts {
  let days = Math.floor(v);
  let ms = Math.round((v - days) * 86400000);
  if (ms >= 86400000) { ms -= 86400000; days += 1; }
  let t;
  if (date1904) t = Date.UTC(1904, 0, 1) + days * 86400000;
  else if (days === 60) return mk(1900, 2, 29, 3, ms, NaN);     // Excel が持っている存在しない日
  else if (days < 60) {
    // 【変更 0.1282】1900 年 3 月 1 日より前は、曜日を Excel と同じにする (Excel は 1900 年を閏年とみなすので、1 を日曜とし、実際の曜日と
    // 1 日ずれる)。0 は Excel と同じ「1900 年 1 月 0 日」(土曜)。作者の PC の Excel で 1 が Sun、59 が Tue、0 の m/d が 1/0 と確かめ、
    // 作者の決定「Excel に合わせる」(2026-12-07、0.967 の N-3 の見直し)。0.1281 までは実際の曜日 (1 が月曜) と 1899-12-31 だった
    t = Date.UTC(1899, 11, 31) + days * 86400000;
    if (days === 0) return mk(1900, 1, 0, 6, ms, t);
    const d0 = new Date(t);
    return mk(d0.getUTCFullYear(), d0.getUTCMonth() + 1, d0.getUTCDate(), (days + 6) % 7, ms, t);
  }
  else t = Date.UTC(1899, 11, 30) + days * 86400000;
  const d = new Date(t);
  return mk(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay(), ms, t);
}
function mk(y: number, m: number, d: number, wd: number, ms: number, t: number): NfParts {
  return { y, m, d, wd, H: Math.floor(ms / 3600000), M: Math.floor(ms / 60000) % 60, S: Math.floor(ms / 1000) % 60, ms: ms % 1000, t };
}
function era(p: NfParts) {
  const t = Number.isFinite(p.t) ? p.t : Date.UTC(p.y, p.m - 1, p.d);
  for (const e of ERAS) if (t >= e.t) return { e, y: p.y - e.y + 1 };
  return null;
}
// 日付・時刻の形の文字にする (Excel の日付の数から。1904 年起点の帳簿にも合わせる)
function fmtDate(v: number, sec: NfSection, date1904: boolean | undefined, width?: number): string {
  // 【修正 0.185】9999/12/31 (2958465) より先は日付にしない。とても大きな数に日付の書式が
  // 付いていると、月・曜日の名前が引けずに例外になり、その先の行が出なくなっていた。
  // 【変更 0.1391】負の数と 9999/12/31 の後は、Excel と同じくセルを「#」で埋める (経過時間 1 つだけの [h]・[mm]・[ss] は負の値を「-24」のように出す)。
  // 0.1371 までは数のまま (-1 など) 出し、日付の欄に数が混じって見えた (作者の PC の Excel 16 で確かめた。21 回目のレビューの R9)
  const T = sec.toks;
  const onlyEl = T.every(t => t.t === 'el' || t.t === 'lit') && T.filter(t => t.t === 'el').length === 1;
  if (onlyEl && v < 0) return '-' + fmtDate(-v, sec, date1904, width);
  // 【変更 0.3541】日付の上限 (9999/12/31) は基準で違う。1904 年基準では 2957003 (0.3540 までは 1900 年基準の 2958465 のままで、10000 年の日付を出した。
  // 0.418 のレビューの O8)
  if (!onlyEl && (v < 0 || Math.floor(v) > (date1904 ? 2957003 : 2958465))) {
    return '#'.repeat(Math.max(1, Math.min(60, Math.floor(width || 8))));
  }
  // 【修正 0.209】秒の小数を出さないときは、先に秒へ丸めてから日付に分ける。0.208 は日付を決めたあとで
  // 秒を丸めていたので、0 時の直前が「同じ日の 24:00:00」になっていた。
  // 【修正 0.506】秒の小数を出すときも、出す桁へ先に丸める (mm:ss.0 が切り捨てになっていた)。経過時間 ([h] など) も丸めた後の値から作る
  // (1:59:59.6 を [h]:mm:ss にすると、時は切り捨て・分と秒は繰り上がりで 1:00:00 になっていた)
  const fsT = T.find(t => t.t === 'fs');
  const rk = 10 ** (fsT ? Math.min(3, fsT.n || 1) : 0);
  const vr = Math.round(v * 86400 * rk) / rk / 86400;
  const p = parts(vr, date1904);
  const ampm = sec.hasAmpm;
  let out = '';
  const pad = (n: number, k: number) => String(n).padStart(k, '0');
  // 秒の小数を出すかどうかで、秒の丸め方が変わる
  const fsTok = T.find(t => t.t === 'fs');
  let S = p.S, M = p.M, H = p.H;
  if (!fsTok && p.ms >= 500) {
    S += 1;
    if (S === 60) { S = 0; M += 1; if (M === 60) { M = 0; H += 1; } }
  }
  const total = vr * 86400;
  // [DBNum] の欄: 位取り (place) か 1 字ずつか
  // 【変更 0.1391】[DBNum3] (全角の数字) の日付は、月・日・時なども 1 字ずつ (Excel は 12 日を「１２日」と書き、「十２日」としない。
  // 作者の PC の Excel 16 で確かめた。21 回目のレビューの R5)
  const db = (x: string, place = true) => !sec.dbnum ? x : (place && sec.dbnum !== 3 ? dbPlace(x, sec.dbnum) : dbDigits(x, sec.dbnum));
  for (const t of T) {
    switch (t.t) {
      case 'lit': out += t.s; break;
      case 'dt': {
        const n = t.n || 1;
        switch (t.c) {
          case 'y': out += db(n <= 2 ? pad(p.y % 100, 2) : pad(p.y, 4), false); break;
          case 'm':
            if (t.min) out += db(n >= 2 ? pad(M, 2) : String(M));
            else if (n === 1) out += db(String(p.m));
            else if (n === 2) out += db(pad(p.m, 2));
            else if (n === 3) out += MON[p.m - 1].slice(0, 3);
            else if (n === 5) out += MON[p.m - 1][0];
            else out += MON[p.m - 1];
            break;
          case 'd':
            if (n === 1) out += db(String(p.d));
            else if (n === 2) out += db(pad(p.d, 2));
            else if (n === 3) out += sec.jp ? JDAY[p.wd] : DAY[p.wd].slice(0, 3);
            else out += sec.jp ? JDAY[p.wd] + '曜日' : DAY[p.wd];
            break;
          case 'h': {
            let hh = H;
            if (ampm) { hh = hh % 12; if (hh === 0) hh = 12; }
            out += db(n >= 2 ? pad(hh, 2) : String(hh));
            break;
          }
          case 's': out += db(n >= 2 ? pad(S, 2) : String(S)); break;
          case 'a': out += n >= 4 ? JDAY[p.wd] + '曜日' : JDAY[p.wd]; break;
          case 'g': { const e = era(p); out += e ? e.e.n[Math.min(2, n - 1)] : ''; break; }
          case 'r': {   // 【追加 0.13261】和暦の年
            const e = era(p);
            out += !e ? db(String(p.y), false) : (n >= 2 ? e.e.n[2] : '') + db(pad(e.y, 2), true);
            break;
          }
          case 'e': {
            const e = era(p);
            if (!e) { out += db(String(p.y), false); break; }
            out += (sec.gannen && e.y === 1) ? '元' : db(n >= 2 ? pad(e.y, 2) : String(e.y));
            break;
          }
        }
        break;
      }
      case 'el': {
        const k = ({ h: 3600, m: 60, s: 1 } as Record<string, number>)[t.u!];
        out += db(String(Math.floor((total + 1e-6) / k)).padStart(t.n || 1, '0'));
        break;
      }
      case 'fs': { const fn = t.n || 1; out += '.' + db(String(Math.floor(p.ms / 10 ** (3 - fn))).padStart(fn, '0'), false); break; }
      case 'ampm':
        out += t.f === 3 ? (H < 12 ? '午前' : '午後') : t.f === 2 ? (H < 12 ? 'AM' : 'PM') : (H < 12 ? 'A' : 'P');
        break;
      case 'd': out += t.c === '0' ? '0' : ''; break;
      case 'dot': out += '.'; break;
      case 'slash': out += '/'; break;
      case 'comma': out += ','; break;
      case 'pct': out += '%'; break;
    }
  }
  return out;
}

// 返り値: { text, color } / color は書式の [赤] などの色 (無ければ null)
function format(v: unknown, code: string, opts?: { width?: number; date1904?: boolean }) {
  const o = opts || {};
  const secs = compile(code || 'General');
  if (typeof v === 'string') {
    const ts = secs.length >= 4 ? secs[3] : (secs[0]?.isText ? secs[0] : null);
    if (!ts) return { text: v, color: null };
    let out = '';
    for (const t of ts.toks) if (t.t === 'at') out += v; else if (t.t === 'lit') out += t.s;
    return { text: out, color: ts.color };
  }
  if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', color: null };
  if (typeof v !== 'number' || !Number.isFinite(v)) return { text: String(v), color: null };
  const { sec, abs } = pickSection(secs, v);
  if (!sec) return { text: general(v, o.width), color: null };
  if (sec.isGeneral && !sec.hasDigits && !sec.isDate) {
    let out = '';
    for (const t of sec.toks) {
      if (t.t === 'gen') { const g = general(abs ? Math.abs(v) : v, o.width); out += sec.dbnum ? dbGeneral(g, sec.dbnum) : g; }
      else if (t.t === 'lit') out += t.s;
    }
    return { text: out, color: sec.color };
  }
  if (sec.isDate) {
    return { text: fmtDate(v, sec, o.date1904, o.width), color: sec.color };
  }
  // 【変更 0.1391】文字の区分 (@ のある区分) しか無い書式では、数は書式を当てずに G/標準 で出す (Excel と同じ。@" 様" の 1 は「1」)。
  // 0.1371 までは @ に数を入れて「1 様」と出した (作者の PC の Excel 16 で確かめた。21 回目のレビューの R4)
  if (sec.isText && !sec.hasDigits) return { text: general(v, o.width), color: null };
  if (sec.dbnum) return { text: dbNumberText(sec, x => fmtNumber(v, x as NfNumSection, abs, o.width)), color: sec.color };
  return { text: fmtNumber(v, sec as NfNumSection, abs, o.width), color: sec.color };
}
// 【変更 0.1734】即時関数 (export const NumFmt = (() => { … return { … }; })()) をやめ、中の関数をモジュールの直下に置いた (中身はそのまま、字下げだけ)
export const NumFmt = { format, codeFor, isDateCode, general, BUILTIN };
