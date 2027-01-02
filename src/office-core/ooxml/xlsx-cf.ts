// 【追加 0.14011】Excel の条件付き書式 (ECMA-376 Part 1 の 18.3.1.18) の判定。読みは rust/kernels/src/office/ooxml/xlsx_cf.rs。
// 式は比較・四則・文字の連結とよく使う関数だけを計算し、読めない式の条件は当てない (間違った色を付けないため)。
import type { XlBorderSide, XlCell, XlSheet } from './xlsx';

export interface XlDxf { b?: boolean; i?: boolean; u?: boolean; strike?: boolean; color?: string; fill?: string; bl?: XlBorderSide; br?: XlBorderSide; bt?: XlBorderSide; bb?: XlBorderSide; fmt?: string; }
interface Cfvo { type?: string; val?: string; gte: boolean; }
interface Scale { cfvo: Cfvo[]; colors: string[]; hide?: boolean; set?: string; reverse?: boolean; }
export interface XlCfRule {
  priority: number; type?: string; op?: string; text?: string; period?: string; rank?: number; std?: number;
  stop?: boolean; percent?: boolean; bottom?: boolean; above?: boolean; equal?: boolean;
  f: string[]; dxf?: XlDxf | null; scale?: Scale; bar?: Scale; icon?: Scale;
}
export interface XlCfRaw { sqref: string; rules: XlCfRule[]; }
/* セル 1 つに当てる結果。bar は幅の割合 (0〜1)、icon は印の字と色 */
export interface XlCfHit { dxf: XlDxf; fill?: string; bar?: { ratio: number; color: string }; icon?: { ch: string; color: string }; hideValue?: boolean; }

type Val = number | string | boolean | null;   // null は空のセル
const ERR = Symbol('err');
type Res = Val | typeof ERR;
interface Range { r1: number; c1: number; r2: number; c2: number; }

const colNum = (s: string) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function parseRange(t: string): Range | null {
  const m = /^\$?([A-Za-z]{1,3})?\$?(\d+)?(?::\$?([A-Za-z]{1,3})?\$?(\d+)?)?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return null;
  const c1 = m[1] ? colNum(m[1]) : 1, r1 = m[2] ? +m[2] : 1;
  const two = t.includes(':');
  const c2 = two ? (m[3] ? colNum(m[3]) : 16384) : (m[1] ? c1 : 16384), r2 = two ? (m[4] ? +m[4] : 1048576) : (m[2] ? r1 : 1048576);
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

// ---- 式の計算 -----------------------------------------------------------------------------------
type Node = (dr: number, dc: number, r: number, c: number) => Res;
const num = (v: Res): number | typeof ERR => v === ERR ? ERR : v === null ? 0 : typeof v === 'boolean' ? +v : typeof v === 'number' ? v : v.trim() !== '' && Number.isFinite(+v) ? +v : ERR;
const str = (v: Res): string => v === null || v === ERR ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v);
const truth = (v: Res): boolean => v === true || (typeof v === 'number' && v !== 0);
// Excel の大小: 数 < 文字 < 真偽値。空は相手の型の 0・空の文字。文字は大文字と小文字を分けない
function compare(a: Val, b: Val): number {
  const blank = (o: Val): Val => typeof o === 'string' ? '' : typeof o === 'boolean' ? false : 0;
  const x = a === null ? blank(b) : a, y = b === null ? blank(a) : b;
  const rank = (v: Val) => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  const p = typeof x === 'string' ? x.toLowerCase() : Number(x), q = typeof y === 'string' ? y.toLowerCase() : Number(y);
  return p < q ? -1 : p > q ? 1 : 0;
}
const todaySerial = (date1904: boolean) => {
  const d = new Date();
  return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - (date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30))) / 86400000);
};
/* 式 1 つを関数にする。読めない式は null */
function compile(src: string, get: (r: number, c: number) => Val | typeof ERR, date1904: boolean): Node | null {
  if (src.length > 8192) return null;   // 【追加 0.14101】Excel の式の長さの上限。長い式は計算のときに呼び出しが深くなりすぎる
  const toks = src.replace(/^=/, '').match(/"(?:[^"]|"")*"|<>|<=|>=|\$?[A-Za-z]{1,3}\$?\d+(?![\w(])|\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?|[A-Za-z_][\w.]*(?=\()|TRUE|FALSE|[-+*/^&=<>(),%]|\S/gi) || [];
  let i = 0, depth = 0, bad = false;
  const eat = (t: string) => toks[i] === t && (i++, true);
  const fail = (): Node => { bad = true; return () => ERR; };
  const bin = (next: () => Node, ops: Record<string, (a: Res, b: Res) => Res>) => (): Node => {
    let a = next();
    while (toks[i] !== undefined && Object.hasOwn(ops, toks[i]!)) {
      const f = ops[toks[i++]!]!, x = a, y = next();
      a = (dr, dc, r, c) => { const p = x(dr, dc, r, c), q = y(dr, dc, r, c); return p === ERR || q === ERR ? ERR : f(p, q); };
    }
    return a;
  };
  const arith = (f: (a: number, b: number) => number) => (a: Res, b: Res): Res => { const x = num(a), y = num(b); if (x === ERR || y === ERR) return ERR; const v = f(x, y); return Number.isFinite(v) ? v : ERR; };
  const cmp = (f: (n: number) => boolean) => (a: Res, b: Res): Res => f(compare(a as Val, b as Val));
  const primary = (): Node => {
    if (++depth > 40) return fail();
    const t = toks[i++];
    let out: Node;
    if (t === undefined) return fail();
    if (t === '(') { out = expr(); if (!eat(')')) return fail(); }
    else if (t === '-') { const x = primary(); out = (...a) => { const v = num(x(...a)); return v === ERR ? ERR : -v; }; }
    else if (t === '+') out = primary();
    else if (t.startsWith('"')) { if (t.length < 2 || !t.endsWith('"')) return fail(); const s = t.slice(1, -1).replaceAll('""', '"'); out = () => s; }
    else if (/^\d/.test(t)) { const v = +t; out = () => v; }
    else if (/^(TRUE|FALSE)$/i.test(t) && toks[i] !== '(') { const v = t.toUpperCase() === 'TRUE'; out = () => v; }
    else if (/^\$?[A-Za-z]{1,3}\$?\d+$/.test(t) && toks[i] !== '(') {
      const m = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(t)!;
      const absC = !!m[1], col = colNum(m[2]!), absR = !!m[3], row = +m[4]!;
      out = (dr, dc) => get(absR ? row : row + dr, absC ? col : col + dc);
    } else if (eat('(')) {
      const args: Node[] = [];
      if (!eat(')')) { do args.push(expr()); while (eat(',')); if (!eat(')')) return fail(); }
      out = call(t.toUpperCase(), args);
    } else return fail();
    depth--;
    return out;
  };
  const call = (name: string, a: Node[]): Node => {
    const one = (f: (v: Res) => Res): Node => a.length === 1 ? (...x) => f(a[0]!(...x)) : fail();
    const n1 = (f: (v: number) => number) => one(v => { const n = num(v); return n === ERR ? ERR : f(n); });
    switch (name) {
      case 'AND': case 'OR': return (...x) => { const v = a.map(f => f(...x)); if (v.includes(ERR)) return ERR; return name === 'AND' ? v.every(truth) : v.some(truth); };
      case 'NOT': return one(v => v === ERR ? ERR : !truth(v));
      case 'IF': return a.length >= 2 ? (...x) => { const v = a[0]!(...x); return v === ERR ? ERR : truth(v) ? a[1]!(...x) : a[2] ? a[2](...x) : false; } : fail();
      case 'MOD': return a.length === 2 ? (...x) => arith((p, q) => p - q * Math.floor(p / q))(a[0]!(...x), a[1]!(...x)) : fail();
      case 'ROW': return a.length ? fail() : (_dr, _dc, r) => r;
      case 'COLUMN': return a.length ? fail() : (_dr, _dc, _r, c) => c;
      case 'TODAY': return a.length ? fail() : () => todaySerial(date1904);
      case 'ISBLANK': return one(v => v === null);
      case 'ISNUMBER': return one(v => typeof v === 'number');
      case 'ISTEXT': return one(v => typeof v === 'string');
      case 'ISERROR': return one(v => v === ERR);
      case 'LEN': return one(v => v === ERR ? ERR : str(v).length);
      case 'TRIM': return one(v => v === ERR ? ERR : str(v).replace(/ +/g, ' ').replace(/^ | $/g, ''));
      case 'ABS': return n1(Math.abs);
      case 'INT': return n1(Math.floor);
      case 'LEFT': case 'RIGHT': return a.length >= 1 && a.length <= 2 ? (...x) => {
        const s = a[0]!(...x), n = a[1] ? num(a[1](...x)) : 1;
        return s === ERR || n === ERR || n < 0 ? ERR : name === 'LEFT' ? str(s).slice(0, n) : n ? str(s).slice(-n) : '';
      } : fail();
      default: return fail();
    }
  };
  const power = bin(primary, { '^': arith((p, q) => p ** q) });
  const term = bin(power, { '*': arith((p, q) => p * q), '/': arith((p, q) => p / q) });
  const sum = bin(term, { '+': arith((p, q) => p + q), '-': arith((p, q) => p - q) });
  const concat = bin(sum, { '&': (a, b) => str(a) + str(b) });
  const expr: () => Node = bin(concat, { '=': cmp(n => n === 0), '<>': cmp(n => n !== 0), '<': cmp(n => n < 0), '>': cmp(n => n > 0), '<=': cmp(n => n <= 0), '>=': cmp(n => n >= 0) });
  const root = expr();
  return bad || i !== toks.length ? null : root;
}

// ---- 値の集まりと色 -------------------------------------------------------------------------------
interface Stats { nums: number[]; sorted: number[]; mean: number; sd: number; count: Map<string, number>; }
const keyOf = (v: Val) => typeof v === 'string' ? 's' + v.toLowerCase() : typeof v + String(v);
function percentile(sorted: number[], p: number): number {
  const x = (sorted.length - 1) * Math.min(100, Math.max(0, p)) / 100, i = Math.floor(x);
  return sorted[i]! + ((sorted[i + 1] ?? sorted[i]!) - sorted[i]!) * (x - i);
}
function mixColor(a: string, b: string, t: number): string {
  const p = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map(i => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, '0')).join('');
}
const RED = '#c0392b', YEL = '#b8860b', GRN = '#2e8b57', GRY = '#666666';
function iconOf(set: string, i: number): { ch: string; color: string } {
  const n = +set[0]! || 3;
  const color = /Gray/.test(set) ? GRY : n === 3 ? [RED, YEL, GRN][i]! : n === 4 ? [RED, YEL, YEL, GRN][i]! : [RED, YEL, YEL, YEL, GRN][i]!;
  if (/Arrows/.test(set)) return { ch: (n === 3 ? ['↓', '→', '↑'] : n === 4 ? ['↓', '↘', '↗', '↑'] : ['↓', '↘', '→', '↗', '↑'])[i]!, color };
  if (/Flags/.test(set)) return { ch: '⚑', color };
  if (/Symbols/.test(set)) return { ch: ['✖', '!', '✔'][i]!, color };
  if (/Rating|Quarters/.test(set)) return { ch: (n === 4 ? (/Quarters/.test(set) ? ['○', '◔', '◑', '●'] : ['▁', '▃', '▅', '▇']) : ['○', '◔', '◑', '◕', '●'])[i]!, color: GRY };
  return { ch: '●', color: set === '4TrafficLights' && i === 0 ? '#000000' : set === '4RedToBlack' ? ['#000000', GRY, '#e6a0a0', RED][i]! : color };
}

// ---- 判定 -----------------------------------------------------------------------------------------
/* シートの条件付き書式を、(行, 列) で引く関数にする。条件が無ければ null */
export function makeCondFormat(sh: XlSheet, date1904: boolean): ((r: number, c: number) => XlCfHit | null) | null {
  if (!sh.condFmt?.length) return null;
  const cellAt = (r: number, c: number): XlCell | undefined => sh.rows.get(r)?.cells.get(c);
  const get = (r: number, c: number): Val | typeof ERR => { const x = cellAt(r, c); return !x || x.v === null ? null : x.t === 'e' ? ERR : x.v; };
  const formulas = new Map<string, Node | null>();   // しきい値の式はセルごとに読み直さない
  const compiled = (src: string) => { let f = formulas.get(src); if (f === undefined) formulas.set(src, f = compile(src, get, date1904)); return f; };
  const rules = sh.condFmt.flatMap(cf => {
    const ranges = cf.sqref.split(/\s+/).map(parseRange).filter((x): x is Range => !!x);
    if (!ranges.length) return [];
    // 範囲がとても多いと Math.min(...) は例外になるので、畳んで求める
    const top = ranges.reduce((m, g) => ({ r: Math.min(m.r, g.r1), c: Math.min(m.c, g.c1) }), { r: Infinity, c: Infinity });
    let stats: Stats | null = null;
    // 範囲の中の値の数・平均・同じ値の個数 (使う条件のときに 1 度だけ作る)
    const statsOf = (): Stats => {
      if (stats) return stats;
      const nums: number[] = [], count = new Map<string, number>();
      for (const [r, row] of sh.rows) {
        if (!ranges.some(g => r >= g.r1 && r <= g.r2)) continue;
        for (const [c, x] of row.cells) {
          if (x.v === null || x.v === '' || x.t === 'e' || !ranges.some(g => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2)) continue;
          if (typeof x.v === 'number') nums.push(x.v);
          count.set(keyOf(x.v), (count.get(keyOf(x.v)) || 0) + 1);
        }
      }
      const mean = nums.reduce((s, v) => s + v, 0) / (nums.length || 1);
      const sd = Math.sqrt(nums.reduce((s, v) => s + (v - mean) ** 2, 0) / (nums.length || 1));
      return stats = { nums, sorted: [...nums].sort((a, b) => a - b), mean, sd, count };
    };
    return cf.rules.map(rule => ({ rule, ranges, top, statsOf, fs: rule.f.map(f => compile(f, get, date1904)) }));
  }).sort((a, b) => a.rule.priority - b.rule.priority);

  return (r, c) => {
    let hit: XlCfHit | null = null;
    for (const { rule, ranges, top, statsOf, fs } of rules) {
      if (!ranges.some(g => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2)) continue;
      const cell = cellAt(r, c);
      const v = get(r, c);
      const ev = (i: number): Res => { const f = fs[i]; return f ? f(r - top.r, c - top.c, r, c) : ERR; };
      const out: XlCfHit = hit || { dxf: {} };
      let on = false;
      // しきい値 (cfvo) の数
      const at = (o: Cfvo, st: Stats): number | null => {
        const min = st.sorted[0]!, max = st.sorted.at(-1)!;
        if (o.type === 'min') return min;
        if (o.type === 'max') return max;
        const f = o.val === undefined ? null : compiled(o.val);
        const n = f ? num(f(r - top.r, c - top.c, r, c)) : ERR;
        if (n === ERR) return null;
        return o.type === 'percent' ? min + (max - min) * n / 100 : o.type === 'percentile' ? percentile(st.sorted, n) : n;
      };
      const scale = rule.scale || rule.bar || rule.icon;
      if (scale) {
        if (typeof v !== 'number') continue;
        const st = statsOf(), th = scale.cfvo.map(o => at(o, st));
        if (!th.length || th.some(x => x === null)) continue;
        const t = th as number[];
        if (rule.scale && !out.fill && scale.colors.length === t.length) {
          let k = 0;
          while (k < t.length - 2 && v > t[k + 1]!) k++;
          const span = t[k + 1]! - t[k]!;
          out.fill = mixColor(scale.colors[k]!, scale.colors[k + 1]!, span > 0 ? Math.min(1, Math.max(0, (v - t[k]!) / span)) : 0);
          on = true;
        } else if (rule.bar && !out.bar && t.length >= 2) {
          const span = t[1]! - t[0]!;
          const x = span > 0 ? Math.min(1, Math.max(0, (v - t[0]!) / span)) : 1;
          out.bar = { ratio: 0.1 + 0.8 * x, color: scale.colors[0] || '#638ec6' };   // Excel の既定の長さ (幅の 10%〜90%)
          if (scale.hide) out.hideValue = true;
          on = true;
        } else if (rule.icon && !out.icon) {
          let k = 0;
          for (let j = 1; j < t.length; j++) if (scale.cfvo[j]!.gte ? v >= t[j]! : v > t[j]!) k = j;
          out.icon = iconOf(scale.set || '3TrafficLights1', scale.reverse ? t.length - 1 - k : k);
          if (scale.hide) out.hideValue = true;
          on = true;
        }
      } else {
        const text = str(v).toLowerCase(), want = (rule.text || '').toLowerCase();
        switch (rule.type) {
          case 'expression': on = truth(ev(0)); break;
          case 'cellIs': {
            const a = ev(0), b = ev(1);
            if (v === ERR || a === ERR) break;
            const d = compare(v, a);
            if (rule.op === 'between' || rule.op === 'notBetween') {
              if (b === ERR) break;
              const [lo, hi] = compare(a, b) <= 0 ? [a, b] : [b, a];
              const inside = compare(v, lo) >= 0 && compare(v, hi) <= 0;
              on = rule.op === 'between' ? inside : !inside;
            } else on = rule.op === 'equal' ? d === 0 : rule.op === 'notEqual' ? d !== 0 : rule.op === 'greaterThan' ? d > 0
              : rule.op === 'greaterThanOrEqual' ? d >= 0 : rule.op === 'lessThan' ? d < 0 : rule.op === 'lessThanOrEqual' ? d <= 0 : false;
            break;
          }
          case 'containsText': on = !!want && text.includes(want); break;
          case 'notContainsText': on = !!want && !text.includes(want); break;
          case 'beginsWith': on = !!want && text.startsWith(want); break;
          case 'endsWith': on = !!want && text.endsWith(want); break;
          case 'containsBlanks': on = v !== ERR && str(v).trim() === ''; break;
          case 'notContainsBlanks': on = v === ERR || str(v).trim() !== ''; break;
          case 'containsErrors': on = v === ERR; break;
          case 'notContainsErrors': on = v !== ERR; break;
          case 'duplicateValues': case 'uniqueValues': {
            if (v === ERR || v === null || v === '') break;
            const n = statsOf().count.get(keyOf(v)) || 0;
            on = rule.type === 'duplicateValues' ? n > 1 : n === 1;
            break;
          }
          case 'top10': {
            if (typeof v !== 'number') break;
            const { sorted } = statsOf();
            const n = Math.min(sorted.length, Math.max(1, rule.percent ? Math.floor(sorted.length * (rule.rank || 10) / 100) : rule.rank || 10));
            on = rule.bottom ? v <= sorted[n - 1]! : v >= sorted[sorted.length - n]!;
            break;
          }
          case 'aboveAverage': {
            if (typeof v !== 'number') break;
            const { mean, sd } = statsOf();
            const d = v - (mean + (rule.above ? 1 : -1) * (rule.std || 0) * sd);
            on = (rule.equal && d === 0) || (rule.above ? d > 0 : d < 0);
            break;
          }
          case 'timePeriod': {
            if (typeof v !== 'number') break;
            const day = Math.floor(v), now = todaySerial(date1904);
            const date = (s: number) => new Date((date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)) + s * 86400000);
            const week = now - date(now).getUTCDay(), month = (s: number) => date(s).getUTCFullYear() * 12 + date(s).getUTCMonth();
            const p = rule.period;
            on = p === 'today' ? day === now : p === 'yesterday' ? day === now - 1 : p === 'tomorrow' ? day === now + 1
              : p === 'last7Days' ? day <= now && day > now - 7 : p === 'thisWeek' ? day >= week && day < week + 7
                : p === 'lastWeek' ? day >= week - 7 && day < week : p === 'nextWeek' ? day >= week + 7 && day < week + 14
                  : p === 'thisMonth' ? month(day) === month(now) : p === 'lastMonth' ? month(day) === month(now) - 1
                    : p === 'nextMonth' ? month(day) === month(now) + 1 : false;
            break;
          }
        }
        // 空のセルに、値を比べる条件は当てない (空を数える条件と式だけ)
        if (on && (!cell || cell.v === null || cell.v === '') && !['expression', 'containsBlanks', 'cellIs', 'notContainsText'].includes(rule.type || '')) on = false;
        // 優先度の高い条件の性質を残し、無い性質だけを足す
        if (on && rule.dxf) out.dxf = { ...rule.dxf, ...out.dxf };
      }
      if (!on) continue;
      hit = out;
      if (rule.stop) break;
    }
    return hit;
  };
}
