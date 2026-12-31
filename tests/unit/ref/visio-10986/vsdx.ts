// =================================================================================================
// 【追加 0.3502】Visio 2013 以降の図面 (.vsdx・.vsdm・.vssx・.vstx など、ZIP の中に XML) を読む。仕様は公開の [MS-VSDX]。
// ページ (visio/pages/pageN.xml)・マスター (visio/masters/masterN.xml)・スタイル (visio/document.xml の StyleSheets)・
// 色の表 (Colors)・貼った画像 (ForeignData の r:id → visio/media) を読み、model.ts の形 (VDoc) にする。
// セルの値は V (Visio が計算して保存した結果) を使う。式 (F) は計算しない (THEMEVAL などは V に結果がある)。
// =================================================================================================
import { ooxmlAttr, ooxmlChild, ooxmlRelId, readRels, sniffImage } from '../../../../src/office-core/common/prelude';
import type { OfficeZip } from '../../../../src/office-core/common/prelude';
import { VISIO_MASTERS, VISIO_PAGES, VISIO_SHAPES } from '../../../../src/common/limits';
import { readTheme } from '../../../../src/office-core/visio/theme';
import type { VDoc, VMaster, VPage, VSection, VShape, VStyle, VTextRun, VRow } from '../../../../src/office-core/visio/model';

const intOrNull = (v: string | null) => { if (v === null || v === '') return null; const n = Number(v); return Number.isInteger(n) ? n : null; };
function* kids(el: Element | null, name?: string) {
  if (!el) return;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (!name || c.localName === name) yield c;
}
/** Cell・Section・Row を読む (シェイプ・スタイル・ページのシートで共通) */
function readSheet(el: Element, cells: Map<string, string>, sections: Map<string, VSection>) {
  for (const c of kids(el)) {
    if (c.localName === 'Cell') {
      const n = ooxmlAttr(c, 'N'), v = ooxmlAttr(c, 'V');
      if (n !== null && v !== null) cells.set(n, v);
    } else if (c.localName === 'Section') {
      const n = ooxmlAttr(c, 'N') || '', ix = ooxmlAttr(c, 'IX') ?? '';
      const sec: VSection = { n, ix, del: ooxmlAttr(c, 'Del') === '1', cells: new Map(), rows: new Map() };
      for (const r of kids(c)) {
        if (r.localName === 'Cell') { const cn = ooxmlAttr(r, 'N'), cv = ooxmlAttr(r, 'V'); if (cn !== null && cv !== null) sec.cells.set(cn, cv); continue; }
        if (r.localName !== 'Row') continue;
        const row: VRow = { t: ooxmlAttr(r, 'T') || '', del: ooxmlAttr(r, 'Del') === '1', cells: new Map() };
        for (const rc of kids(r, 'Cell')) {
          const cn = ooxmlAttr(rc, 'N'), cv = ooxmlAttr(rc, 'V');
          if (cn === null) continue;
          // NURBSTo の E・PolylineTo の A は値ではなく式 (NURBS(…)・POLYLINE(…)) に点が入る
          const f = ooxmlAttr(rc, 'F');
          if (f && /^\s*(NURBS|POLYLINE)\s*\(/i.test(f)) row.cells.set(cn, f);
          else if (cv !== null) row.cells.set(cn, cv);
          else if (f !== null && f !== 'Inh' && f !== 'No Formula') row.cells.set(cn, f);
        }
        sec.rows.set(ooxmlAttr(r, 'IX') ?? ooxmlAttr(r, 'N') ?? String(sec.rows.size), row);
      }
      sections.set(n + ':' + ix, sec);
    }
  }
}
/** <Text> の中身を、Character (cp)・Paragraph (pp) の印ごとに分ける。fld は表示の値がそのまま入っている */
function readText(el: Element): VTextRun[] {
  const out: VTextRun[] = [];
  let cp = '0', pp = '0';
  const walk = (n: Node) => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 || c.nodeType === 4) { if (c.nodeValue) out.push({ text: c.nodeValue, cp, pp }); continue; }
      if (c.nodeType !== 1) continue;
      const e = c as Element;
      if (e.localName === 'cp') cp = ooxmlAttr(e, 'IX') ?? '0';
      else if (e.localName === 'pp') pp = ooxmlAttr(e, 'IX') ?? '0';
      else if (e.localName === 'fld') { if (e.textContent) out.push({ text: e.textContent, cp, pp }); }
      else walk(e);
    }
  };
  walk(el);
  return out;
}

interface ReadCtx { z: OfficeZip; rels: Map<string, { target: string }>; count: { n: number }; notes: string[]; }
// vsdx の Shape 要素 1 つを読む (セル・セクション・文字・中のグループ・貼った画像)。数が VISIO_SHAPES を超えたら止める
async function readShape(el: Element, ctx: ReadCtx, depth: number): Promise<VShape | null> {
  if (++ctx.count.n > VISIO_SHAPES) return null;
  const s: VShape = {
    id: intOrNull(ooxmlAttr(el, 'ID')) ?? -1, type: ooxmlAttr(el, 'Type') || 'Shape',
    master: intOrNull(ooxmlAttr(el, 'Master')), masterShape: intOrNull(ooxmlAttr(el, 'MasterShape')),
    lineStyle: intOrNull(ooxmlAttr(el, 'LineStyle')), fillStyle: intOrNull(ooxmlAttr(el, 'FillStyle')), textStyle: intOrNull(ooxmlAttr(el, 'TextStyle')),
    cells: new Map(), sections: new Map(), text: null, children: [], foreign: null,
  };
  readSheet(el, s.cells, s.sections);
  const t = ooxmlChild(el, 'Text');
  if (t) s.text = readText(t);
  const fd = ooxmlChild(el, 'ForeignData');
  if (fd) {
    const rel = ooxmlChild(fd, 'Rel');
    const id = rel ? ooxmlRelId(rel) : null;
    const r = id ? ctx.rels.get(id) : null;
    if (r) {
      try {
        const b = await ctx.z.bytes(r.target);
        if (b) s.foreign = { bytes: b, kind: sniffImage(b) || (/\.emf$/i.test(r.target) ? 'emf' : /\.wmf$/i.test(r.target) ? 'wmf' : 'unknown') };
      } catch { ctx.notes.push('貼った画像を読めませんでした (' + r.target + ')。'); }
    } else if (fd.textContent && /^[A-Za-z0-9+/=\s]+$/.test(fd.textContent.trim())) {   // .vdx の形 (中身を base64 で持つ)
      try {
        const bin = atob(fd.textContent.replace(/\s+/g, ''));
        const b = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
        s.foreign = { bytes: b, kind: sniffImage(b) || (ooxmlAttr(fd, 'ForeignType') === 'EnhMetaFile' ? 'emf' : ooxmlAttr(fd, 'ForeignType') === 'MetaFile' ? 'wmf' : 'unknown') };
      } catch { ctx.notes.push('貼った画像を読めませんでした。'); }
    }
  }
  if (depth < 32) {
    const sh = ooxmlChild(el, 'Shapes');
    for (const c of kids(sh, 'Shape')) { const k = await readShape(c, ctx, depth + 1); if (k) s.children.push(k); }
  }
  return s;
}
async function readShapes(root: Element | null, ctx: ReadCtx): Promise<VShape[]> {
  const out: VShape[] = [];
  for (const c of kids(ooxmlChild(root, 'Shapes'), 'Shape')) { const s = await readShape(c, ctx, 0); if (s) out.push(s); }
  return out;
}
function indexShapes(shapes: VShape[], m: Map<number, VShape>) {
  for (const s of shapes) { if (s.id >= 0 && !m.has(s.id)) m.set(s.id, s); indexShapes(s.children, m); }
}

export interface VsdxResult { doc: VDoc; notes: string[]; cut: boolean; }
/** ZIP の中の Visio の図面を読む */
export async function readVsdx(z: OfficeZip): Promise<VsdxResult> {
  const notes: string[] = [];
  const top = await readRels(z, '');
  const docRel = [...top.values()].find(r => r.type === 'document');
  const docPart = docRel ? docRel.target : 'visio/document.xml';
  const doc: VDoc = { pages: [], masters: new Map(), styles: new Map(), colors: [], fonts: new Map(), theme: null };
  const count = { n: 0 };
  // スタイル・色
  const dx = await z.xml(docPart);
  const droot = dx?.documentElement || null;
  for (const st of kids(ooxmlChild(droot, 'StyleSheets'), 'StyleSheet')) {
    const id = intOrNull(ooxmlAttr(st, 'ID'));
    if (id === null) continue;
    const s: VStyle = { id, lineStyle: intOrNull(ooxmlAttr(st, 'LineStyle')), fillStyle: intOrNull(ooxmlAttr(st, 'FillStyle')), textStyle: intOrNull(ooxmlAttr(st, 'TextStyle')), cells: new Map(), sections: new Map() };
    readSheet(st, s.cells, s.sections);
    doc.styles.set(id, s);
  }
  for (const c of kids(ooxmlChild(droot, 'Colors'), 'ColorEntry')) {
    const ix = intOrNull(ooxmlAttr(c, 'IX')), rgb = ooxmlAttr(c, 'RGB');
    if (ix !== null && ix >= 0 && ix < 4096 && rgb) doc.colors[ix] = rgb;
  }
  let fi = 0;
  for (const f of kids(ooxmlChild(droot, 'FaceNames'), 'FaceName')) {
    const id = intOrNull(ooxmlAttr(f, 'ID')) ?? fi;
    fi++;
    const nm = ooxmlAttr(f, 'NameU') || ooxmlAttr(f, 'Name');
    if (nm) doc.fonts.set(id, nm);
  }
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
    for (const m of kids(mx?.documentElement || null, 'Master')) {
      if (++n > VISIO_MASTERS) { notes.push('マスターが多いため、' + VISIO_MASTERS + ' 個までを読みました。'); break; }
      const id = intOrNull(ooxmlAttr(m, 'ID'));
      const rel = ooxmlChild(m, 'Rel');
      const rid = rel ? ooxmlRelId(rel) : null;
      const part = rid ? mrels.get(rid) : null;
      if (id === null || !part) continue;
      const px = await z.xml(part.target);
      const prels = await readRels(z, part.target);
      const shapes = await readShapes(px?.documentElement || null, { z, rels: prels, count, notes });
      // 図形集の一覧の仕様に合わせて、名前は Name (無ければ NameU)、Hidden='1' は隠す印
      const vm: VMaster = { id, name: ooxmlAttr(m, 'Name') || ooxmlAttr(m, 'NameU') || '', shapes, byId: new Map() };
      if (ooxmlAttr(m, 'Hidden') === '1') vm.hidden = true;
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
  for (const p of kids(px?.documentElement || null, 'Page')) {
    if (++pn > VISIO_PAGES) { notes.push('ページが多いため、' + VISIO_PAGES + ' 枚までを表示しています。'); break; }
    const rel = ooxmlChild(p, 'Rel');
    const rid = rel ? ooxmlRelId(rel) : null;
    const part = rid ? prels.get(rid) : null;
    const page: VPage = {
      id: intOrNull(ooxmlAttr(p, 'ID')) ?? pn, name: ooxmlAttr(p, 'Name') || ooxmlAttr(p, 'NameU') || ('ページ ' + pn),
      background: ooxmlAttr(p, 'Background') === '1', backPage: intOrNull(ooxmlAttr(p, 'BackPage')),
      cells: new Map(), sections: new Map(), shapes: [],
    };
    const sheet = ooxmlChild(p, 'PageSheet');
    if (sheet) readSheet(sheet, page.cells, page.sections);
    if (part) {
      const cx = await z.xml(part.target);
      const crels = await readRels(z, part.target);
      page.shapes = await readShapes(cx?.documentElement || null, { z, rels: crels, count, notes });
    }
    doc.pages.push(page);
  }
  const cut = count.n > VISIO_SHAPES;
  if (cut) notes.push('図形が多いため、' + VISIO_SHAPES.toLocaleString('ja-JP') + ' 個までを読みました。');
  return { doc, notes, cut };
}
