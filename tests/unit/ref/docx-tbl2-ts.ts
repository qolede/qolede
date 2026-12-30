// 【追加 0.11101】0.11043 までの page-flow.ts の renderTable が行の開始列・縦の結合・列数を計算していた所を凍結したもの。
// refTbl (0.11034 の読み) の結果から 0.11101 の rust/kernels/src/office/ooxml/docx.rs の tbl_json と同じ形 (行 b・a・e、セル [番号, 設定, g, span, rs, hidden]、ge) を作る
import { refTbl } from './docx-tbl-ts';

export function refTbl2(tbl: Element, idx: (e: Element) => number) {
  const tr0 = refTbl(tbl, idx);
  const rows: { k: number; p: any; before: number; after: number; end: number; cells: { ti: number; tcPr: any; g: number; span: number; vm: string | null; rs: number; hidden?: boolean }[] }[] = [];
  for (const rd of tr0.r) {
    const trPr = rd.p as any;
    if (trPr?.del) continue;
    const before = trPr ? trPr.before : 0, after = trPr ? trPr.after : 0;
    const cells = [];
    let g = before;
    for (const [ti, tcPr] of rd.c as [number, any][]) {
      const span = tcPr ? tcPr.span : 1;
      cells.push({ ti, tcPr, g, span, vm: tcPr ? tcPr.vm : null, rs: 1 } as { ti: number; tcPr: any; g: number; span: number; vm: string | null; rs: number; hidden?: boolean });
      g += span;
    }
    rows.push({ k: rd.k, p: trPr, before, after, end: g, cells });
  }
  for (let r = 0; r < rows.length; r++) {
    for (const c of rows[r].cells) {
      if (c.vm !== 'restart') continue;
      for (let k = r + 1; k < rows.length; k++) {
        const d = rows[k].cells.find(x => x.g === c.g);
        if (d && d.vm === 'cont') { c.rs++; d.hidden = true; } else break;
      }
    }
  }
  let ge = tr0.g.length;
  for (const r of rows) if (r.end > ge) ge = r.end;
  return {
    t: tr0.t, g: tr0.g, ge,
    r: rows.map(r => ({ k: r.k, p: r.p, b: r.before, a: r.after, e: r.end, c: r.cells.map(c => [c.ti, c.tcPr, c.g, c.span, c.rs, c.hidden ? 1 : 0]) })),
  };
}
