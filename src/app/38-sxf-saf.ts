// =================================================================================================
// 【追加 0.575】SXF の属性ファイル SAF (SxfSaf)。図面と同じフォルダの「図面ファイル名.SAF」(附属書 属性付加機構編 2-3)。
//   中身は XML: 根 SxfAttributeXML、AttributeSet (内容が属性セット識別番号)、Figure (id・name) > AttrSetRef (id) > [AttrGroup >] Attr (name)。
//   図面を開いたときに読み、属性セットの一覧を属性の欄に出す。図形を押して属性を見る機能は今は無い。
//   属性「画像」は、ラスタのファイル名 (共通属性セット編 3-4) なので、ATRF のラスタに結び付ける。
// =================================================================================================
import { markRasterBlue } from '../cad-engine/index';
import type { CadDocument } from '../cad-engine/index';
import { escapeHtml } from './00-prelude';
import { AppState } from './02-app-state';
import type { FileRec } from './02-file-rec';
import { sniffTextEncoding } from './11-file-types-records';

export interface SafSet { id: string; name: string; version: string; designedBy: string; figures: number }
export interface SafInfo { version: string; sets: SafSet[]; figures: number; images: Map<string, string> }
const local = (e: Element) => e.localName || e.nodeName;
const row = (tag: string, val: string) => '<div class="attr-row"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';

export const SxfSaf = {
  parse(text: string): SafInfo {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('XML として読み取れません');
    const root = doc.documentElement;
    if (!root || local(root) !== 'SxfAttributeXML') throw new Error('根の要素が SxfAttributeXML ではありません');
    const all = Array.from(root.getElementsByTagName('*'));
    const sets: SafSet[] = all.filter(e => local(e) === 'AttributeSet').map(e => ({
      id: (e.textContent || '').trim(), name: e.getAttribute('name') || '', version: e.getAttribute('version') || '', designedBy: e.getAttribute('designedBy') || '', figures: 0 }));
    const figs = all.filter(e => local(e) === 'Figure');
    const images = new Map<string, string>();
    for (const f of figs) {
      const inside = Array.from(f.getElementsByTagName('*'));
      const seen = new Set<string>();
      for (const r of inside) if (local(r) === 'AttrSetRef') seen.add(r.getAttribute('id') || '');
      for (const s of sets) if (seen.has(s.id)) s.figures++;
      const img = inside.find(a => local(a) === 'Attr' && a.getAttribute('name') === '画像');
      const id = f.getAttribute('id');
      if (img && id && (img.textContent || '').trim()) images.set(id, (img.textContent || '').trim());
    }
    return { version: root.getAttribute('version') || '', sets, figures: figs.length, images };
  },
  // 同じフォルダの同じ名前の SAF (大文字小文字は問わない。「図面.SAF」と「図面.P21.SAF」)
  find(fileData: FileRec): FileRec | null {
    const dir = fileData.id.slice(0, fileData.id.lastIndexOf('/') + 1);
    const low = fileData.name.toLowerCase();
    for (const nm of [low.replace(/\.[^.]*$/, '') + '.saf', low + '.saf']) {
      for (const i of AppState.fileNameAll.get(nm) || []) {
        const r = AppState.files[i];
        if (r && r.file && r.id.slice(0, r.id.lastIndexOf('/') + 1) === dir) return r;
      }
    }
    return null;
  },
  // ATRF のラスタに SAF の「画像」を結び付け、枠を青くする。描く前に呼ぶ
  applyImages(doc: CadDocument, saf: SafInfo) {
    const rs = doc._sxfRasters;
    if (!rs) return;
    for (const r of rs) if (!r.file) r.file = saf.images.get(r.figId) || null;
    const blocks = doc.blocks();
    for (const k of Object.keys(blocks)) for (const e of blocks[k].entities()) {
      const p = e.properties(), i = p.rasterIdx;
      if (i !== undefined && rs[i] && rs[i].file) markRasterBlue(p);
    }
  },
  rowsFor(saf: SafInfo | null, safNote: string, rasters: number, title?: Array<[string, string]>) {
    let h = '';
    // 【追加 0.578】表題欄の値 (図面名・工事名・尺度ほか)
    if (title) for (const [k, v] of title) h += row('表題 ' + k, v);
    if (saf) h += row('SXF 属性', '属性セット ' + saf.sets.length.toLocaleString() + ' 件' +
      (saf.sets.length ? ': ' + saf.sets.map(s => (s.name || '(名前なし)') + (s.figures ? ' (図形 ' + s.figures.toLocaleString() + ' 件)' : '')).join('、') : ''));
    else if (safNote) h += row('SXF 属性', safNote);
    if (rasters) h += row('ラスタ', rasters.toLocaleString() + ' 枚');
    return h;
  },
  // 図面を開いたときの処理。属性の欄の HTML (エスケープ済み) を返す
  async prepare(fileData: FileRec, doc: CadDocument) {
    let saf: SafInfo | null = null, note = '';
    const rec = /\.(p21|sfc|sxf|sfz|p2z)$/i.test(fileData.name) ? SxfSaf.find(fileData) : null;
    if (rec && rec.file) {
      try {
        const u8 = new Uint8Array(await rec.file.arrayBuffer());
        saf = SxfSaf.parse(new TextDecoder(sniffTextEncoding(u8)).decode(u8));
        SxfSaf.applyImages(doc, saf);
      } catch (e) { note = rec.name + ' を読めませんでした (' + ((e as Error).message || e) + ')'; }
    }
    return SxfSaf.rowsFor(saf, note, (doc._sxfRasters || []).filter(r => r.file).length, doc._sxfTitle);
  }
};
