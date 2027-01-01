// 【凍結 0.11141】0.11121 (5f554a9) の src/cad-engine/mtext-layout.ts の写し (import の位置だけ直した)。本体からは使わず、直さない。
// 【追加 0.3434】MTEXT の組み版 (折り返し・段組み・段落の揃え・字下げ・タブ・字ごとの書式・積み上げ)。
//   0.3433 までは書式を外した字を、改行だけで 1 行ずつ同じ大きさで描いた。そのため幅 (41) を決めた注記が 1 行の長い文になって枠や
//   図面の外へ伸び、段組みは 1 列につながり、揃え (\pqc) とタブは捨て、色・高さなどの字ごとの書式も効かなかった
//   (DXF の OSS との突き合わせ dxf-oss-1212 の I1〜I6)。
//   組み方は AutoCAD の MTEXT と ezdxf (MIT) の text_layout・dxf-viewer (MPL-2.0、考え方だけ) の TextRenderer に合わせた:
//   ・幅 (41。段組みなら段の幅 48) を超える所で折り返す。英数字は空白で、日本語・中国語は字の間で折る。行頭に句読点・閉じ括弧・
//     小さい仮名・長音を置かない、行末に開き括弧を置かない (禁則)。1 語が幅より長いときは字の間で折る
//   ・段落の字下げ (\pi 1 行目・\pl 左・\pr 右) とタブの位置 (\pt、無ければ字の高さ × 4 ごと) は字の高さの倍数。右・中のタブも
//   ・段落の揃え (\pq) は左・右・中・両端・均等。揃えの無い段落は付け位置 (71) の左右に従う
//   ・段組み (DXF の 75〜79・48・49・50、R2000 の拡張データ ACAD_MTEXT_COLUMN_INFO) は段の高さ (固定) か図形の高さ (46) で次の段へ。
//     \N でも次の段へ
//   ・行の高さはその行の一番高い字。行送りは今までどおり字の高さ × 1.2 × 行送りの倍率 (44)
//   長さはすべて図面の単位で、左上を原点に右・下へ (y は下が正)。描く側 (app/formats/cad/cad-renderer の _paintMtext) が向きと付け位置で置く。
import type { MtItem, MtPara, MtStyle } from '../../../src/cad-engine/common/mtext';

export interface MtColumns { type: number; count: number; width: number; gutter: number; heights: number[]; auto: boolean; reversed?: boolean; }
/** 置いた字の並び 1 つ (x は行の左から、y は行の基線) */
export interface MtPlaced { x: number; y: number; w: number; it: MtItem; }
export interface MtLayout { items: MtPlaced[]; width: number; height: number; lines: number; }
export interface MtLayoutOpts {
  h: number;            // MTEXT の文字の高さ (40)
  width: number;        // 幅 (41)。0 なら折り返さない
  spacing: number;      // 行送り (字の高さに対する倍率。1.2 × 44)
  hAlign: number;       // 付け位置の左右 (1 左・2 中・3 右)
  columns?: MtColumns | null;
  defHeight?: number;   // 図形の高さ (46。段組みで段の高さの決まらないとき)
  /** 字の幅 (図面の単位)。st の高さ・幅の倍率・字間は呼ぶ側で掛けない (ここで掛ける) */
  measure: (s: string, st: MtStyle, hAbs: number) => number;
}
// 行頭に置かない字・行末に置かない字 (JIS X 4051 の禁則の主なもの)
const NO_START = new Set(Array.from('、。，．,.・：；？！!?)]}）〕］｝〉》」』】〙〗ゝゞヽヾ々ー〜ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ’”%％‰℃°'));
const NO_END = new Set(Array.from('([{（〔［｛〈《「『【〘〖‘“'));
// 漢字・かな・ハングル・全角の字など (1 字ごとに折り返せる字) か
const isCjk = (c: number) => (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef) || (c >= 0x20000 && c <= 0x3134f);

/** 折り返しの単位: 英数字の語・空白・日本語の 1 字・タブ・積み上げ */
interface Unit { kind: 'text' | 'space' | 'tab' | 'stack'; s: string; it: MtItem; w: number; hAbs: number; glue: boolean; }   // glue: 前の単位と離さない (禁則)

// 段落の字の並びを、折り返しの単位 (語・空白・タブ・積み上げ文字) に分け、それぞれの幅を量る
function unitsOf(items: MtItem[], o: MtLayoutOpts): Unit[] {
  const out: Unit[] = [];
  for (const it of items) {
    const hAbs = o.h * it.st.h;
    if (it.k === 'tab') { out.push({ kind: 'tab', s: '', it, w: 0, hAbs, glue: false }); continue; }
    if (it.k === 'stack') {
      const sh = { ...it.st, h: it.st.h * 0.7 };
      const w = it.kind === '#' ? o.measure(it.a + '/' + it.b, sh, hAbs * 0.7) : Math.max(o.measure(it.a, sh, hAbs * 0.7), o.measure(it.b, sh, hAbs * 0.7));
      out.push({ kind: 'stack', s: '', it, w: w + hAbs * 0.1, hAbs, glue: false });
      continue;
    }
    // 字の並びを語・空白・日本語の字に分ける
    const chars = Array.from(it.s);
    let word = '';
    const pushWord = () => {
      if (!word) return;
      out.push({ kind: 'text', s: word, it, w: o.measure(word, it.st, hAbs), hAbs, glue: false });
      word = '';
    };
    for (const ch of chars) {
      const c = ch.codePointAt(0) || 0;
      if (ch === ' ' || ch === '　') { pushWord(); out.push({ kind: 'space', s: ch, it, w: o.measure(ch, it.st, hAbs), hAbs, glue: false }); continue; }
      if (isCjk(c) || NO_START.has(ch) && word === '') {
        pushWord();
        out.push({ kind: 'text', s: ch, it, w: o.measure(ch, it.st, hAbs), hAbs, glue: false });
        continue;
      }
      word += ch;
    }
    pushWord();
  }
  // 禁則: 行頭に置かない字は前と、行末に置かない字は後ろとつなぐ
  for (let i = 1; i < out.length; i++) {
    const u = out[i], p = out[i - 1];
    if (u.kind === 'space' || p.kind === 'space' || u.kind === 'tab' || p.kind === 'tab') continue;
    const first = Array.from(u.s)[0] || '', last = Array.from(p.s).pop() || '';
    const latinPair = u.kind === 'text' && p.kind === 'text' && !isCjk(first.codePointAt(0) || 0) && !isCjk(last.codePointAt(0) || 0) && p.it === u.it;
    if (NO_START.has(first) || NO_END.has(last) || latinPair) u.glue = true;
  }
  return out;
}
/** 長すぎる語を幅に収まる所で字の間に切る */
function splitLong(u: Unit, room: number, o: MtLayoutOpts): [Unit, Unit] | null {
  const ch = Array.from(u.s);
  if (ch.length < 2 || u.it.k !== 'text') return null;
  let k = 1;
  while (k < ch.length && o.measure(ch.slice(0, k + 1).join(''), u.it.st, u.hAbs) <= room) k++;
  const a = ch.slice(0, k).join(''), b = ch.slice(k).join('');
  return [{ ...u, s: a, w: o.measure(a, u.it.st, u.hAbs) }, { ...u, s: b, w: o.measure(b, u.it.st, u.hAbs), glue: false }];
}

// MTEXT の段落を折り返して並べ、字の塊ごとの位置 (段組みなら段も) と全体の幅・高さ・行の数を求める
export function layoutMtext(paras: MtPara[], o: MtLayoutOpts): MtLayout {
  const h = o.h > 0 ? o.h : 1;
  const col = o.columns && o.columns.type > 0 && o.columns.width > 0 ? o.columns : null;
  const wrapW = col ? col.width : o.width > 0 ? o.width : 0;
  const placed: MtPlaced[] = [];
  let colIdx = 0, y = 0, maxW = 0, lineCount = 0, maxY = 0;
  const colHeight = (i: number) => {
    if (!col) return Infinity;
    if (!col.auto && col.heights.length) return col.heights[Math.min(i, col.heights.length - 1)] || Infinity;
    return o.defHeight && o.defHeight > 0 ? o.defHeight : Infinity;
  };
  // colX は段 i の左の位置。nextColumn は次の段へ移る (段組みでなければ false)
  const colX = (i: number) => (col ? i * (col.width + col.gutter) : 0);
  const nextColumn = () => { if (!col) return false; colIdx++; y = 0; return true; };
  for (let pi = 0; pi < paras.length; pi++) {
    const para = paras[pi];
    if (para.column && pi > 0) { if (!nextColumn()) { /* 段組みでなければ改行と同じ */ } }
    const pp = para.props;
    const left = pp.left * h, right = pp.right * h, first = (pp.left + pp.indent) * h;
    const units = unitsOf(para.items, o);
    const align = pp.align || (o.hAlign === 2 ? 3 : o.hAlign === 3 ? 2 : 1);
    const tabStops = pp.tabs.length ? pp.tabs : [];
    const nextTab = (x: number) => {
      for (const t of tabStops) if (t.at * h > x + 1e-9) return t;
      const step = 4 * h;
      return { at: (Math.floor(x / step + 1e-9) + 1) * step / h, kind: 'l' as const };
    };
    let isFirst = true;
    // 1 行ずつ。row の並びは units[rowStart] からの単位と 1 つずつ対応する
    const lines: Array<{ units: Array<Unit & { x: number }>; x0: number; width: number; last: boolean }> = [];
    let idx = 0;
    if (!units.length) lines.push({ units: [], x0: first, width: 0, last: true });
    while (idx < units.length) {
      const x0 = isFirst ? first : left;
      const avail = wrapW > 0 ? Math.max(h, wrapW - x0 - right) : Infinity;
      const rowStart = idx;
      const row: Array<Unit & { x: number }> = [];
      let x = 0;
      while (idx < units.length) {
        const u = units[idx];
        if (u.kind === 'tab') {
          const t = nextTab(x0 + x);
          let nx = t.at * h - x0;
          if (t.kind !== 'l') {   // 右・中のタブ: 次のタブまでの字の幅で寄せる
            let segW = 0;
            for (let j = idx + 1; j < units.length && units[j].kind !== 'tab'; j++) segW += units[j].w;
            nx = Math.max(x, t.kind === 'r' ? nx - segW : nx - segW / 2);
          }
          row.push({ ...u, x, w: Math.max(0, nx - x) });
          x = Math.max(x, nx);
          idx++;
          continue;
        }
        const hasInk = row.some(r => r.kind !== 'space' && r.kind !== 'tab');
        if (wrapW > 0 && u.kind !== 'space' && x + u.w > avail + 1e-9) {
          if (hasInk) {
            // ここで折る。禁則でつながった単位は一緒に次の行へ (行の頭まで戻るときは禁則を破って折る)
            let b = idx;
            while (b > rowStart && units[b].glue) b--;
            if (b > rowStart && row.slice(0, b - rowStart).some(r => r.kind !== 'space' && r.kind !== 'tab')) { row.length = b - rowStart; idx = b; }
            break;
          }
          // 1 語が行より長い: 字の間で切る
          const sp = splitLong(u, avail - x, o);
          if (sp) { units.splice(idx, 1, sp[0], sp[1]); row.push({ ...sp[0], x }); x += sp[0].w; idx++; break; }
        }
        row.push({ ...u, x });
        x += u.w;
        idx++;
      }
      // 行末の空白は幅に数えない
      let end = row.length;
      while (end > 0 && (row[end - 1].kind === 'space')) end--;
      const w = end ? row[end - 1].x + row[end - 1].w : 0;
      // 折った次の行頭の空白は捨てる
      if (idx < units.length) while (idx < units.length && units[idx].kind === 'space') idx++;
      lines.push({ units: row.slice(0, end), x0, width: w, last: idx >= units.length });
      isFirst = false;
    }
    for (const ln of lines) {
      const lh = Math.max(h, ...ln.units.map(u => u.hAbs));
      const step = lh * o.spacing;
      if (col && y > 0 && y + lh > colHeight(colIdx) + 1e-9 && (col.type !== 1 || !(col.count >= 1) || colIdx < col.count - 1)) nextColumn();
      const base = y + lh;   // 基線 (字の下)
      const boxW = wrapW > 0 ? wrapW - ln.x0 - right : 0;
      let shift = 0, gapAdd = 0;
      if (boxW > 0) {
        if (align === 2) shift = boxW - ln.width;
        else if (align === 3) shift = (boxW - ln.width) / 2;
        else if ((align === 4 && !ln.last) || align === 5) {
          const n = ln.units.length - 1;
          if (n > 0 && ln.width < boxW) gapAdd = (boxW - ln.width) / n;
        }
      }
      ln.units.forEach((u, k) => {
        if (u.kind === 'tab') return;
        const x = colX(colIdx) + ln.x0 + u.x + shift + gapAdd * k;
        const prev = placed[placed.length - 1];
        // 同じ書式で続く字 (空白も) は 1 つにまとめる (描く回数を減らし、字詰めを保つ)
        if ((u.kind === 'text' || u.kind === 'space') && prev && prev.it.k === 'text' && u.it.k === 'text' && prev.it.st === u.it.st && prev.y === base && Math.abs(prev.x + prev.w - x) < 1e-6 * h) {
          prev.it = { ...prev.it, s: prev.it.s + u.s };
          prev.w += u.w;
          return;
        }
        if (u.kind === 'space') return;
        placed.push({ x, y: base, w: u.w, it: u.kind === 'text' ? { ...u.it, s: u.s } as MtItem : u.it });
      });
      const right0 = colX(colIdx) + ln.x0 + Math.max(ln.width + shift, 0);
      if (right0 > maxW) maxW = right0;
      y += step;
      if (base > maxY) maxY = base;
      lineCount++;
    }
  }
  // 付け位置の左右に使う幅: 折り返す幅があればその幅 (段組みなら段の並び全体)
  const width = col ? col.count * col.width + Math.max(0, col.count - 1) * col.gutter : wrapW > 0 ? wrapW : maxW;
  return { items: placed, width, height: maxY, lines: lineCount };
}

/** 字の幅の見積もり (canvas の無い所。半角は高さの 0.6、全角は 1) */
export function estimateMeasure(s: string, st: MtStyle, hAbs: number) {
  let w = 0;
  for (const ch of s) { const c = ch.codePointAt(0) || 0; w += isCjk(c) && !(c >= 0xff61 && c <= 0xff9f) ? 1 : 0.6; }
  return w * hAbs * (st.wf > 0 ? st.wf : 1) * (st.trk > 0 ? st.trk : 1);
}
