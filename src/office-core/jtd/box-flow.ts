// 【追加 0.18231】つながった文字枠に本文を流す。文章は前の無い枠が持ち、1 つの枠に入りきらない行は次の枠へ送る。
//   1 つの枠の行の数は (高さ − 上下の余白) に行送りが入る回数。最後の枠に入りきらない分は、最後の枠に残す
import type { JtdxBlock, JtdxBlocks, JtdxPara, JtdxRun, JtdxTextBox } from './jtdx';

// 枠の 1 行に入る半角の字数と、枠に入る行の数
function roomOf(tb: JtdxTextBox, pagePt: number, pitchMm: number): [number, number] {
  const f = tb.frame!;
  const [pl, pr, pt, pb] = tb.pad.map(v => v / 100);
  const fontPt = Math.max(4, Math.min(100, tb.sizePt || pagePt));
  const fontMm = fontPt * 25.4 / 72;
  const w = f.w / 100 - pl - pr, h = f.h / 100 - pt - pb;
  const len = tb.vertical ? h : w, depth = tb.vertical ? w : h;
  const pitch = tb.lineGap !== null ? fontMm + tb.lineGap / 100 : pitchMm > 0 ? pitchMm * Math.max(1, Math.ceil(fontMm * 0.95 / pitchMm - 1e-6)) : fontMm * 1.25;
  const cols = tb.halfChars && tb.halfChars / 2 * fontMm <= len + 0.05 * fontMm ? tb.halfChars : Math.floor(len / (fontMm / 2) + 0.05);
  return [Math.max(2, cols), Math.max(1, Math.floor(depth / pitch + 0.05))];
}
const widthOf = (c: string) => (c <= 'ÿ' || (c >= '｡' && c <= 'ﾟ')) ? 1 : 2;

// 段落を頭から lines 行だけ取る。used: 使った行の数、rest: 残り (全部入れば null)
function cutPara(p: JtdxPara, cols: number, lines: number): { head: JtdxPara; rest: JtdxPara | null; used: number } {
  let used = 1, col = 0;
  for (let i = 0; i < p.runs.length; i++) {
    const r: JtdxRun = p.runs[i]!;
    const chars = [...r.text];
    for (let k = 0; k < chars.length; k++) {
      const w = widthOf(chars[k]!);
      if (col + w <= cols) { col += w; continue; }
      if (used < lines) { used++; col = w; continue; }
      const head = { ...p, runs: [...p.runs.slice(0, i), ...(k ? [{ ...r, text: chars.slice(0, k).join('') }] : [])] };
      return { head, rest: { ...p, runs: [{ ...r, text: chars.slice(k).join('') }, ...p.runs.slice(i + 1)] }, used };
    }
    if (r.lineBreak && i + 1 < p.runs.length) {
      if (used >= lines) return { head: { ...p, runs: p.runs.slice(0, i + 1) }, rest: { ...p, runs: p.runs.slice(i + 1) }, used };
      used++; col = 0;
    }
  }
  return { head: p, rest: null, used };
}

/** つながった枠の先頭の文章を、枠ごとに分けた写しを返す (つながりの無い枠はそのまま) */
export function flowTextBoxes(boxes: JtdxTextBox[], pagePt: number, pitchMm: number): JtdxTextBox[] {
  if (!boxes.some(b => b.next !== undefined)) return boxes;
  const byFrame = new Map<number, JtdxTextBox>();
  for (const b of boxes) if (b.frame) byFrame.set(b.frame.id, b);
  const pointed = new Set(boxes.map(b => b.next));
  const out = new Map<JtdxTextBox, JtdxTextBox>();
  for (const head of boxes) {
    if (head.next === undefined || !head.frame || pointed.has(head.frame.id) || !head.blocks.length) continue;
    const chain = [head];
    for (let n: number | undefined = head.next; n !== undefined;) {
      const b = byFrame.get(n);
      // 次の枠が無い・一回りした・自分の文章を持つ枠で打ち切る
      if (!b || chain.includes(b) || b.blocks.length) break;
      chain.push(b);
      n = b.next;
    }
    if (chain.length < 2) continue;
    const queue: JtdxBlock[] = [...head.blocks];
    const ids: number[] = [];
    chain.forEach((tb, k) => {
      const blocks = [] as unknown as JtdxBlocks;
      if (k === chain.length - 1) blocks.push(...queue.splice(0));
      else if (tb.frame) {
        const [cols, lines] = roomOf(tb, pagePt, pitchMm);
        let left = lines;
        while (left > 0 && queue.length) {
          const bl = queue.shift()!;
          if (bl.type !== 'paragraph') { blocks.push(bl); left -= bl.rows.length; continue; }
          const c = cutPara(bl, cols, left);
          blocks.push(c.head);
          left -= c.used;
          if (c.rest) { queue.unshift(c.rest); break; }
        }
      }
      if (k) ids.push(tb.frame!.id);
      out.set(tb, { ...tb, blocks, ...(k ? {} : { whole: head.blocks, chain: ids }) });
    });
  }
  return boxes.map(b => out.get(b) ?? b);
}
