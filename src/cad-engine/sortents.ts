// =================================================================================================
// 【追加 0.1184】描く順 (SORTENTSTABLE。AutoCAD の「表示順序」DRAWORDER で変えた順) を読んで、図形の列を並べ替える。
//   ・表は空間 (モデル・レイアウト) かブロックごとに 1 つ。図形のハンドルと「並べ替えのハンドル」の組を持つ。
//     描く順は並べ替えのハンドルの小さい順。表に無い図形は自分のハンドルで並べる (acad-ts の SortEntitiesTable と同じ考え)。
//   ・DXF: OBJECTS の SORTENTSTABLE (330 が空間・ブロックの BLOCK_RECORD、331 図形・5 並べ替えのハンドルの組)。
//   ・DWG: クラス名 SORTENTSTABLE。本体に組の数 (BL) と並べ替えのハンドル、ハンドル部に空間と図形のハンドル (acad-ts の _readSortentsTable)。
//   ・並べ替えた図面は doc._drawOrder を立て、本体はそれを見て画層ごとでなく図形の列の順に描く。
// =================================================================================================
import type { CadEntity } from './model';

/** 1 つの表。owner は空間・ブロックの BLOCK_RECORD のハンドル、sort は図形のハンドル → 並べ替えのハンドル (どれも大文字の 16 進) */
export interface SortTable { owner: string; sort: Map<string, bigint> }

// ハンドルの字を大文字の 16 進にそろえる (16 進でなければ '')
const hex = (s: string) => { const t = String(s || '').trim().toUpperCase(); return /^[0-9A-F]{1,16}$/.test(t) ? t : ''; };

export const SortEnts = {
  /** DXF の OBJECTS の群コードから表をすべて読む */
  fromDxf(codes: Array<{ code: number; value: string }>): SortTable[] {
    const out: SortTable[] = [];
    let cur: SortTable | null = null, sub = false, ent = '';
    for (const { code, value } of codes) {
      if (code === 0) { if (cur?.owner && cur.sort.size) out.push(cur); cur = value.trim().toUpperCase() === 'SORTENTSTABLE' ? { owner: '', sort: new Map() } : null; sub = false; ent = ''; continue; }
      if (!cur) continue;
      if (code === 100) { sub = value.trim() === 'AcDbSortentsTable'; continue; }
      if (!sub) continue;
      if (code === 330 && !cur.owner) cur.owner = hex(value);
      else if (code === 331) ent = hex(value);
      else if (code === 5 && ent) { const s = hex(value); if (s) cur.sort.set(ent, BigInt('0x' + s)); ent = ''; }
    }
    if (cur?.owner && cur.sort.size) out.push(cur);
    return out;
  },
  /** 図形の列を描く順に並べ替える (その場で)。順が変わったら true。ハンドルの無い図形 (寸法の展開など) は前の図形に付いて動く */
  apply(list: CadEntity[], t: SortTable): boolean {
    if (!list.length || !t.sort.size) return false;
    const keys: bigint[] = [];
    let last = -1n;
    for (const e of list) {
      const pr = typeof e.properties === 'function' ? e.properties() : (e as { _props?: { handle?: string } })._props;   // 用紙空間の列にはビューポート (properties を持たない) も入る
      const h = hex(String(pr?.handle ?? ''));
      if (h) last = t.sort.get(h) ?? BigInt('0x' + h);
      keys.push(last);
    }
    const idx = list.map((_, i) => i);
    idx.sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : a - b));
    if (idx.every((v, i) => v === i)) return false;
    const copy = list.slice();
    for (let i = 0; i < idx.length; i++) list[i] = copy[idx[i]];
    return true;
  }
};
