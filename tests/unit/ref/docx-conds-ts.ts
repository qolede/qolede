// 【追加 0.11131】0.11101 までの page-flow.ts の renderTable が、セルの条件付き書式の当たり (見出し行・縞模様・先頭列・四隅) と
// 罫線の外側か内側かの判断を行・列の番号から調べていた所を凍結したもの。docx_tbl_conds (rust/kernels/src/office/ooxml/docx.rs) と同じ印にして返す
import type { TblLook } from '../../../src/office-core/ooxml/docx';

export function refConds(cells: number[][], look: TblLook, rowBand: number, colBand: number, gEnd: number, nRows: number): number[] {
  const names = ['band1Vert', 'band2Vert', 'band1Horz', 'band2Horz', 'firstCol', 'lastCol', 'firstRow', 'lastRow', 'nwCell', 'neCell', 'swCell', 'seCell'];
  return cells.map(([ri, g, span, rs]) => {
    const conds: string[] = [];
    const lastRi = ri + rs - 1;
    const bodyRi = ri - (look.firstRow ? 1 : 0);
    const bodyG = g - (look.firstCol ? 1 : 0);
    if (!look.noV && bodyG >= 0) conds.push(Math.floor(bodyG / colBand) % 2 === 0 ? 'band1Vert' : 'band2Vert');
    if (!look.noH && bodyRi >= 0) conds.push(Math.floor(bodyRi / rowBand) % 2 === 0 ? 'band1Horz' : 'band2Horz');
    const isFC = look.firstCol && g === 0, isLC = look.lastCol && g + span >= gEnd;
    const isFR = look.firstRow && ri === 0, isLR = look.lastRow && lastRi === nRows - 1;
    if (isFC) conds.push('firstCol');
    if (isLC) conds.push('lastCol');
    if (isFR) conds.push('firstRow');
    if (isLR) conds.push('lastRow');
    if (isFR && isFC) conds.push('nwCell');
    if (isFR && isLC) conds.push('neCell');
    if (isLR && isFC) conds.push('swCell');
    if (isLR && isLC) conds.push('seCell');
    let m = 0;
    for (const c of conds) m |= 1 << names.indexOf(c);
    if (ri === 0) m |= 4096;
    if (lastRi === nRows - 1) m |= 8192;
    if (g === 0) m |= 16384;
    if (g + span >= gEnd) m |= 32768;
    return m;
  });
}
