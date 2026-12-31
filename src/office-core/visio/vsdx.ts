// =================================================================================================
// 【追加 0.3502】Visio 2013 以降の図面 (.vsdx・.vsdm・.vssx・.vstx など、ZIP の中に XML) を読む。仕様は公開の [MS-VSDX]。
// ページ (visio/pages/pageN.xml)・マスター (visio/masters/masterN.xml)・スタイル (visio/document.xml の StyleSheets)・
// 色の表 (Colors)・貼った画像 (ForeignData の r:id → visio/media) を読み、model.ts の形 (VDoc) にする。
// セルの値は V (Visio が計算して保存した結果) を使う。式 (F) は計算しない (THEMEVAL などは V に結果がある)。
//
// 【変更 0.10986】XML の部品の中身の読み (スタイル・色・書体・マスターとページの一覧・シートのセルと行・図形の木・文字の区切り・
//   .vdx の base64 の画像) は計算の部品 (rust/kernels の office/visio/vsdx.rs の vsdx_part) に移した。XML は DOMParser が読んだ木を elTree の字にして渡す。
//   ここは ZIP から部品と関係を読み、部品の結果 (JSON) から模型の物を作り、貼った画像のバイトを ZIP から読むだけ。
//   0.10985 までの TypeScript は tests/unit/ref/visio-10986/vsdx.ts。
// =================================================================================================
import { ignored } from '../../common/ignore';
import { elTree, readRels, sniffImage } from '../common/prelude';
import type { OfficeZip } from '../common/prelude';
import { VISIO_MASTERS, VISIO_PAGES, VISIO_SHAPES } from '../../common/limits';
import { takeResult, withKernels } from '../../common/wasm/kernels';
import { readTheme } from './theme';
import type { VDoc, VMaster, VPage, VRow, VSection, VShape, VStyle } from './model';

type Cells = [string, string][];   // セルの名前と値の組の並び
type Secs = [string, string, string, 0 | 1, Cells, [string, string, 0 | 1, Cells][]][];   // 部品の返す節の並び
type Foreign = [string | null, [number, number] | -1 | null, string | null];   // 貼った画像・OLE の情報
type ShapeRow = [number, string, number | null, number | null, number | null, number | null, number | null, Cells, Secs,   // 部品の返す図形 1 つ
  [string, string, string][] | null, ShapeRow[], Foreign | null];

const cellsOf = (c: Cells) => new Map(c);   // セルの組を表にする
const secsOf = (s: Secs) => new Map(s.map(([k, n, ix, del, cells, rows]): [string, VSection] =>   // 節の並びを表にする
  [k, { n, ix, del: del === 1, cells: cellsOf(cells), rows: new Map(rows.map(([rk, t, rd, rc]): [string, VRow] => [rk, { t, del: rd === 1, cells: cellsOf(rc) }])) }]));

/* XML の部品 (DOM) を部品に渡して読む */
function part<T>(root: Element | null | undefined, kind: number, count = 0, limit = 0): [T, Uint8Array] {
  const t = elTree(root ?? null).join('');
  return withKernels((k, put) => {
    const u = new Uint16Array(t.length);
    for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i);
    const p = put(new Uint8Array(u.buffer));
    k.vsdx_part(p.ptr, t.length, kind, count, limit);
    const r = JSON.parse(new TextDecoder().decode(takeResult(k))) as T;
    if (kind !== 2) return [r, new Uint8Array(0)];
    k.vsdx_bytes();
    return [r, takeResult(k)];
  });
}

interface ReadCtx { z: OfficeZip; rels: Map<string, { target: string }>; count: { n: number }; notes: string[]; }   // 読む間に持ち回るもの (書庫・関係・図形の数・知らせ)
/* 図形の部品 (マスター・ページの中身) を読む。数が VISIO_SHAPES を超えたら止める */
export async function readShapes(root: Element | null, ctx: ReadCtx): Promise<VShape[]> {
  const [r, bytes] = part<{ n: number; s: ShapeRow[] }>(root, 2, ctx.count.n, VISIO_SHAPES);
  ctx.count.n = r.n;
  const make = async (row: ShapeRow): Promise<VShape> => {   // 部品の行から図形と、その子を作る
    const [id, type, master, masterShape, lineStyle, fillStyle, textStyle, cells, secs, text, kids, fd] = row;
    const s: VShape = {
      id, type, master, masterShape, lineStyle, fillStyle, textStyle, cells: cellsOf(cells), sections: secsOf(secs),
      text: text ? text.map(([t, cp, pp]) => ({ text: t, cp, pp })) : null, children: [], foreign: null,
    };
    if (fd) {
      const [rid, b64, ftype] = fd;
      const rel = rid ? ctx.rels.get(rid) : null;
      if (rel) {
        try {
          const b = await ctx.z.bytes(rel.target);
          if (b) s.foreign = { bytes: b, kind: sniffImage(b) || (/\.emf$/i.test(rel.target) ? 'emf' : /\.wmf$/i.test(rel.target) ? 'wmf' : 'unknown') };
        } catch { ctx.notes.push('貼った画像を読めませんでした (' + rel.target + ')。'); }
      } else if (b64 === -1) ctx.notes.push('貼った画像を読めませんでした。');
      else if (b64) {   // .vdx の形 (中身を base64 で持つ)
        const b = bytes.slice(b64[0], b64[0] + b64[1]);
        s.foreign = { bytes: b, kind: sniffImage(b) || (ftype === 'EnhMetaFile' ? 'emf' : ftype === 'MetaFile' ? 'wmf' : 'unknown') };
      }
    }
    for (const k of kids) s.children.push(await make(k));
    return s;
  };
  const out: VShape[] = [];
  for (const row of r.s) out.push(await make(row));
  return out;
}
function indexShapes(shapes: VShape[], m: Map<number, VShape>) {   // 図形を (中の図形も) 番号で引ける表に入れる (同じ番号は先のものを残す)
  for (const s of shapes) { if (s.id >= 0 && !m.has(s.id)) m.set(s.id, s); indexShapes(s.children, m); }
}

/* 本体の部品 (スタイル・色・書体) を文書に読み込む */
export function readDocumentPart(doc: VDoc, root: Element | null) {
  const [d] = part<{ st: [number, number | null, number | null, number | null, Cells, Secs][]; co: [number, string][]; fo: [number, string][] }>(root, 0);
  for (const [id, lineStyle, fillStyle, textStyle, cells, secs] of d.st) {
    const s: VStyle = { id, lineStyle, fillStyle, textStyle, cells: cellsOf(cells), sections: secsOf(secs) };
    doc.styles.set(id, s);
  }
  for (const [ix, rgb] of d.co) doc.colors[ix] = rgb;
  for (const [id, nm] of d.fo) doc.fonts.set(id, nm);
}

/* base64 の .ico。読めなければ null */
export function iconBytes(e: Element | undefined): Uint8Array | null {
  const s = (e?.textContent ?? '').replace(/\s+/g, '');
  if (!s) return null;
  try {
    const b = Uint8Array.from(atob(s), c => c.charCodeAt(0));
    return b.length > 6 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0 ? b : null;
  } catch (x) { ignored('アイコンが読めなければ名前だけを出す', x); return null; }
}

export interface VsdxResult { doc: VDoc; notes: string[]; cut: boolean; }   // .vsdx を読んだ結果
/* ZIP の中の Visio の図面を読む */
export async function readVsdx(z: OfficeZip): Promise<VsdxResult> {
  const notes: string[] = [];
  const top = await readRels(z, '');
  const docRel = [...top.values()].find(r => r.type === 'document');
  const docPart = docRel ? docRel.target : 'visio/document.xml';
  const doc: VDoc = { pages: [], masters: new Map(), styles: new Map(), colors: [], fonts: new Map(), theme: null };
  const count = { n: 0 };
  // スタイル・色・書体
  const dx = await z.xml(docPart);
  readDocumentPart(doc, dx?.documentElement ?? null);
  const drels = await readRels(z, docPart);
  // テーマ
  const tRel = [...drels.values()].find(r => r.type === 'theme');
  if (tRel) { try { doc.theme = readTheme(await z.xml(tRel.target)); } catch { notes.push('テーマを読めなかったため、テーマの色は既定の色で描いています。'); } }
  // マスター
  const mRel = [...drels.values()].find(r => r.type === 'masters');
  if (mRel) {
    const mx = await z.xml(mRel.target);
    const mrels = await readRels(z, mRel.target);
    let n = 0;
    // マスターのアイコン (masters.xml の Icon。図形を描けないマスターの一覧の絵にする)
    const icons = new Map<string, Element>();
    for (const m of mx?.documentElement?.children ?? []) {
      const icon = [...m.children].find(c => c.localName === 'Icon');
      if (icon) icons.set(m.getAttribute('ID') ?? '', icon);
    }
    for (const [id, name, rid, hidden] of part<[number | null, string, string | null, 0 | 1][]>(mx?.documentElement, 1, 0, VISIO_MASTERS)[0]) {
      if (++n > VISIO_MASTERS) { notes.push('マスターが多いため、' + VISIO_MASTERS + ' 個までを読みました。'); break; }
      const prt = rid ? mrels.get(rid) : null;
      if (id === null || !prt) continue;
      const px = await z.xml(prt.target);
      const prels = await readRels(z, prt.target);
      const shapes = await readShapes(px?.documentElement || null, { z, rels: prels, count, notes });
      const vm: VMaster = { id, name, shapes, byId: new Map() };
      if (hidden) vm.hidden = true;
      const icon = iconBytes(icons.get(String(id)));
      if (icon) vm.icon = icon;
      indexShapes(shapes, vm.byId);
      doc.masters.set(id, vm);
    }
  }
  // ページ
  const pRel = [...drels.values()].find(r => r.type === 'pages');
  if (!pRel) throw new Error('ページの一覧 (pages.xml) がありません。');
  const px = await z.xml(pRel.target);
  const prels = await readRels(z, pRel.target);
  let pn = 0;
  for (const [id, name, background, backPage, cells, secs, rid] of part<[number | null, string, boolean, number | null, Cells, Secs, string | null][]>(px?.documentElement, 3, 0, VISIO_PAGES)[0]) {
    if (++pn > VISIO_PAGES) { notes.push('ページが多いため、' + VISIO_PAGES + ' 枚までを表示しています。'); break; }
    const prt = rid ? prels.get(rid) : null;
    const page: VPage = { id: id ?? pn, name: name || ('ページ ' + pn), background, backPage, cells: cellsOf(cells), sections: secsOf(secs), shapes: [] };
    if (prt) {
      const cx = await z.xml(prt.target);
      const crels = await readRels(z, prt.target);
      page.shapes = await readShapes(cx?.documentElement || null, { z, rels: crels, count, notes });
    }
    doc.pages.push(page);
  }
  const cut = count.n > VISIO_SHAPES;
  if (cut) notes.push('図形が多いため、' + VISIO_SHAPES.toLocaleString('ja-JP') + ' 個までを読みました。');
  return { doc, notes, cut };
}
