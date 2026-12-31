// =================================================================================================
// Visio 2003〜2010 の XML の図形集 (.vsx。根は VisioDocument)。マスターの名前・アイコン (base64 の .ico)・図形を読む。
// 2003 の XML はセルを要素で書く (XForm/PinX など) ので、.vsdx の Cell・Section の形に直してから同じ読み取りに渡す。
// 図面の .vdx・テンプレートの .vtx はここでは扱わない。
// =================================================================================================
import { VISIO_MASTERS } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { OfficeError, parseXml } from '../common/prelude';
import type { VDoc, VShape } from './model';
import { readDocumentPart, readShapes } from './vsdx';
import type { OfficeZip } from '../common/prelude';

/* 根の要素が VisioDocument の XML か (先頭の数 KB の文字で見る) */
export const isVisioXml = (head: string) => /<(?:[\w.-]+:)?VisioDocument[\s>/]/.test(head);

const kids = (e: Element, name: string) => [...e.children].filter(c => c.localName === name);

/* base64 の .ico。読めなければ null */
function iconBytes(e: Element | undefined): Uint8Array | null {
  const s = (e?.textContent ?? '').replace(/\s+/g, '');
  if (!s) return null;
  try {
    const b = Uint8Array.from(atob(s), c => c.charCodeAt(0));
    return b.length > 6 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0 ? b : null;
  } catch (x) { ignored('アイコンが読めなければ名前だけを出す', x); return null; }
}

// 描くのに使わない部品
const SKIP = new Set(['Tabs', 'Prop', 'User', 'Control', 'Scratch', 'Connection', 'Act', 'Actions', 'Field', 'Event', 'Help', 'SmartTagDef', 'Protection', 'Data1', 'Data2', 'Data3', 'Icon']);
const ROW_SECTIONS: Record<string, string> = { Char: 'Character', Para: 'Paragraph' };

/* 図形・スタイルの要素 1 つを .vsdx の形 (Cell・Section) に直す */
function toCells(out: Document, src: Element, depth = 0): Element {
  const el = out.createElementNS(null, src.localName);
  for (const a of src.attributes) el.setAttribute(a.name, a.value);
  const add = (parent: Element, name: string, attrs: Record<string, string | null>) => {
    const e = out.createElementNS(null, name);
    for (const [k, v] of Object.entries(attrs)) if (v !== null) e.setAttribute(k, v);
    parent.appendChild(e);
    return e;
  };
  const cell = (parent: Element, c: Element) => add(parent, 'Cell', { N: c.localName, V: c.textContent || null, F: c.getAttribute('F') });
  const rowSections = new Map<string, Element>();
  for (const c of src.children) {
    const n = c.localName;
    if (n === 'Text' || n === 'ForeignData') el.appendChild(out.importNode(c, true));
    else if (n === 'Shapes') {
      const list = add(el, 'Shapes', {});
      if (depth < 32) for (const s of kids(c, 'Shape')) list.appendChild(toCells(out, s, depth + 1));
    } else if (n === 'Geom') {
      const sec = add(el, 'Section', { N: 'Geometry', IX: c.getAttribute('IX') ?? '0', Del: c.getAttribute('Del') });
      for (const r of c.children) {
        if (!r.children.length && /^No/.test(r.localName)) { cell(sec, r); continue; }
        const row = add(sec, 'Row', { T: r.localName, IX: r.getAttribute('IX'), Del: r.getAttribute('Del') });
        for (const x of r.children) cell(row, x);
      }
    } else if (Object.hasOwn(ROW_SECTIONS, n)) {
      let sec = rowSections.get(n);
      if (!sec) rowSections.set(n, sec = add(el, 'Section', { N: ROW_SECTIONS[n]! }));
      const row = add(sec, 'Row', { IX: c.getAttribute('IX') ?? '0', Del: c.getAttribute('Del') });
      for (const x of c.children) cell(row, x);
    } else if (!SKIP.has(n)) for (const x of c.children) cell(el, x);
  }
  return el;
}

// .vsx は 1 つの XML で、書庫の部品は無い (貼った画像は要素の中の base64)
const NO_ZIP = { bytes: async () => null } as unknown as OfficeZip;

export async function readVsx(text: string): Promise<{ doc: VDoc; notes: string[] }> {
  const notes: string[] = [];
  const root = parseXml(text, 'vsx', notes).documentElement;
  if (root.localName !== 'VisioDocument') throw new OfficeError('Visio の図形集 (XML) の形をしていません。');
  const doc: VDoc = { pages: [], masters: new Map(), styles: new Map(), colors: [], fonts: new Map(), theme: null };
  // 図形の読みに渡す形に直した XML
  const out = parseXml('<VisioDocument/>'), top = out.documentElement;
  for (const c of root.children) {
    if (c.localName === 'Colors' || c.localName === 'FaceNames') top.appendChild(out.importNode(c, true));
    else if (c.localName === 'StyleSheets') {
      const list = out.createElementNS(null, 'StyleSheets');
      for (const s of kids(c, 'StyleSheet')) list.appendChild(toCells(out, s));
      top.appendChild(list);
    }
  }
  readDocumentPart(doc, top);
  const ctx = { z: NO_ZIP, rels: new Map<string, { target: string }>(), count: { n: 0 }, notes };
  const index = (shapes: VShape[], m: Map<number, VShape>) => { for (const s of shapes) { if (s.id >= 0 && !m.has(s.id)) m.set(s.id, s); index(s.children, m); } };
  let n = 0;
  for (const m of kids(root, 'Masters').flatMap(x => kids(x, 'Master'))) {
    if (++n > VISIO_MASTERS) { notes.push('マスターが多いため、' + VISIO_MASTERS + ' 個までを読みました。'); break; }
    const name = m.getAttribute('Name') || m.getAttribute('NameU') || '';
    const icon = iconBytes(kids(m, 'Icon')[0]);
    const part = out.createElementNS(null, 'MasterContents'), list = out.createElementNS(null, 'Shapes');
    for (const s of kids(m, 'Shapes').flatMap(x => kids(x, 'Shape'))) list.appendChild(toCells(out, s));
    part.appendChild(list);
    const shapes = await readShapes(part, ctx), byId = new Map<number, VShape>();
    index(shapes, byId);
    // 他のマスターから引けるように、番号はファイルの ID にする (無い・重なるときは順の番号の負の値)
    const given = Number(m.getAttribute('ID') ?? NaN), id = Number.isInteger(given) && !doc.masters.has(given) ? given : -n;
    doc.masters.set(id, { id, name, shapes, byId, ...(m.getAttribute('Hidden') === '1' ? { hidden: true } : {}), ...(icon ? { icon } : {}) });
  }
  return { doc, notes };
}
