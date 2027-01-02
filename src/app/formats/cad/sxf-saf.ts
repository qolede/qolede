// =================================================================================================
// 【追加 0.575】SXF の属性ファイル SAF (SxfSaf)。図面と同じフォルダの「図面ファイル名.SAF」(附属書 属性付加機構編 2-3)。
//   中身は XML: 根 SxfAttributeXML、AttributeSet (内容が属性セット識別番号)、Figure (id・name) > AttrSetRef (id) > [AttrGroup >] Attr (name)。
//   図面を開いたときに読み、属性セットの一覧を属性の欄に出す。図形を押すと、その図形の属性を出す (0.1100、describe)。
//   属性「画像」は、ラスタのファイル名 (共通属性セット編 3-4) なので、ATRF のラスタに結び付ける。
// =================================================================================================
import { ownEntry } from '../../../cad-engine/common/model';
import { CadInsert, CadText, DocumentPostProcessor, markRasterBlue, SxfAttrPick, SxfCheck, SxfFeatureParser } from '../../../cad-engine/index';
import type { SxfAttrGroup } from '../../../cad-engine/index';
import type { CadEntity } from '../../../cad-engine/index';
import { SAF_FILE_BYTES, SXF_CHECK_ENTITIES } from '../../../common/limits';   // 【追加 0.705】
import type { CadDocument } from '../../../cad-engine/index';
import { escapeHtml } from '../../base/prelude';
import { AppState } from '../../base/app-state';
import type { FileRec } from '../../base/file-rec';
import { sniffTextEncoding } from '../../../common/text/encoding';
import { SxfArchive } from './sxf-archive';   // 【追加 0.1097】
import { xmlParserError } from '../../../common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】

export interface SafSet { id: string; name: string; version: string; designedBy: string; figures: number }   // SAF の属性の組 1 つ
export interface SafInfo { version: string; sets: SafSet[]; figures: number; images: Map<string, string>; files: string[]; figIds?: string[]; attrs?: Map<string, SafFigure> }   // SAF を読んだ結果
/* 【追加 0.1100】SAF の 1 図形の属性 (図形識別番号で引く)。図形を押したときに出す */
interface SafAttr { set: string; group: string; name: string; value: string; type: string; unit: string }
export interface SafFigure { name: string; rows: SafAttr[] }   // figIds: 【追加 0.1099】Figure の id
// local は要素の名前 (名前空間の接頭辞を除く)。row は属性の 1 行の HTML
const local = (e: Element) => e.localName || e.nodeName;
const row = (tag: string, val: string) => '<div class="attr-row"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';   // 属性の行の HTML

// 【追加 0.14151】属性タイプのデフォルト単位 (附属書 属性付加機構編 5-1。単位を省略した属性はこの単位)
const DEFAULT_UNITS: Record<string, string> = { ANG: 'rad', SAN: 'sr', LEN: 'm', ARE: 'm2', VOL: 'm3', TIM: 's', AVL: 'rad/s', VEL: 'm/s', ACC: 'm/s2', FRE: 'Hz', RVL: 's-1',
  AFR: 'rad/s', MAS: 'kg', MDN: 'kg/m3', LDN: 'kg/m', IMT: 'kg*m2', MOT: 'kg*m/s', FRC: 'N', FCM: 'N*m', PRS: 'Pa', STS: 'Pa', AHR: 'Pa*s', DAR: 'm2/s', SFT: 'N/m',
  WRK: 'J', PWR: 'W', TMT: 'K', CLT: 'CC', LEC: 'K-1', HET: 'J', HCD: 'W/(m*K)', HCC: 'W/(M2*K)', HBC: 'm2*K/W', HCP: 'J/K', ENT: 'J/K', ECR: 'A', ECG: 'C' };
const unitOf = (unit: string, type: string, value: string) => unit || (value && Object.hasOwn(DEFAULT_UNITS, type) ? DEFAULT_UNITS[type] : '');
// 表題の行の名前と、表題欄属性の名前 (「表題_」の後ろ)
const sameText = (a: string, b: string) => a.normalize('NFKC').replace(/\s/g, '') === b.normalize('NFKC').replace(/\s/g, '');

export const SxfSaf = {
  /* 【追加 0.1100】図面ごとに読んだ SAF */
  byDoc: new WeakMap<CadDocument, SafInfo>(),
  // SAF (SXF の属性の XML) を読み、図形ごとの属性の表にする
  parse(text: string): SafInfo {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (xmlParserError(doc)) throw new Error('XML として読み取れません');
    const root = doc.documentElement;
    if (!root || local(root) !== 'SxfAttributeXML') throw new Error('根の要素が SxfAttributeXML ではありません');
    // 【変更 0.579】属性セットは根の直下。Ver.3.0 は Figure の直下に AttributeSet を直に書く形もある (3.1 は AttrSetRef)。
    // 直に書いたものは名前・版・設計者が同じなら 1 つのセットとして数える
    const kids = (e: Element) => Array.from(e.children);
    const sets: SafSet[] = kids(root).filter(e => local(e) === 'AttributeSet').map(e => ({
      id: (e.textContent || '').trim(), name: e.getAttribute('name') || '', version: e.getAttribute('version') || '', designedBy: e.getAttribute('designedBy') || '', figures: 0 }));
    // 【修正 0.875】属性セットは、番号の表と「名前・版・設計者」の表で引く (同じ鍵は、今までどおり先に出たもの)。0.874 までは図形ごとに
    // 先頭から探したので、セットと図形が数万ある SAF で件数の 2 乗の時間がかかり、図面を開くときに画面が止まった (0.848 のレビュー B4)
    const keyOf = (name: string, version: string, designedBy: string) => JSON.stringify([name, version, designedBy]);
    const byId = new Map<string, SafSet>(), byKey = new Map<string, SafSet>();
    for (const st of sets) {
      if (!byId.has(st.id)) byId.set(st.id, st);
      const k = keyOf(st.name, st.version, st.designedBy);
      if (!byKey.has(k)) byKey.set(k, st);
    }
    const inlineSet = (e: Element) => {   // 要素に直に書いた属性の組を登録する
      const name = e.getAttribute('name') || '', version = e.getAttribute('version') || '', designedBy = e.getAttribute('designedBy') || '';
      const k = keyOf(name, version, designedBy);
      let st = byKey.get(k);
      if (!st) { st = { id: '', name, version, designedBy, figures: 0 }; sets.push(st); byKey.set(k, st); }
      return st;
    };
    const figs = kids(root).filter(e => local(e) === 'Figure');
    const images = new Map<string, string>(), files: string[] = [], attrs = new Map<string, SafFigure>();
    for (const f of figs) {
      const seen = new Set<SafSet>();
      for (const c of kids(f)) {
        const st = local(c) === 'AttrSetRef' ? byId.get(c.getAttribute('id') || '') : (local(c) === 'AttributeSet' ? inlineSet(c) : null);
        if (st) seen.add(st);
      }
      seen.forEach(st => { st.figures++; });
      const id = f.getAttribute('id');
      // 【追加 0.1100】属性を全部持つ (属性セット・属性グループ・名前・値・型・単位)
      const rows: SafAttr[] = [];
      for (const c of kids(f)) {
        const st = local(c) === 'AttrSetRef' ? byId.get(c.getAttribute('id') || '') : (local(c) === 'AttributeSet' ? inlineSet(c) : null);
        for (const a of Array.from(c.getElementsByTagName('*'))) {
          if (local(a) !== 'Attr' || rows.length >= 500) continue;
          const pe = a.parentElement;
          // 【変更 0.14151】属性グループは 2 階層まで (附属書 3-3)。外側の名前も出す
          const groups: string[] = [];
          for (let p = pe; p && local(p) === 'AttrGroup'; p = p.parentElement) groups.unshift(p.getAttribute('name') || '');
          rows.push({ set: st ? st.name : '', group: groups.filter(Boolean).join(' / '), name: a.getAttribute('name') || '',
            value: (a.textContent || '').trim(), type: a.getAttribute('type') || '', unit: a.getAttribute('unit') || '' });
        }
      }
      if (id && !attrs.has(id)) attrs.set(id, { name: f.getAttribute('name') || '', rows });
      for (const a of Array.from(f.getElementsByTagName('*'))) {
        if (local(a) !== 'Attr') continue;
        const nm = a.getAttribute('name'), val = (a.textContent || '').trim();
        if (!val) continue;
        if (nm === '画像' && id) images.set(id, val);
        if (nm === 'ファイル名') files.push(val);
      }
    }
    return { version: root.getAttribute('version') || '', sets, figures: figs.length, images, files, figIds: figs.map(f => f.getAttribute('id') || ''), attrs };
  },
  // 【追加 0.579】UTF-8 (BOM 付きも) と Shift_JIS
  decode(u8: Uint8Array) { return new TextDecoder(sniffTextEncoding(u8)).decode(u8); },
  // 同じフォルダの同じ名前の SAF (大文字小文字は問わない。「図面.SAF」と「図面.P21.SAF」)
  // 【変更 0.579】$$ATRF$$ に属性ファイルの名前があれば、それを先に探す
  find(fileData: FileRec, named?: string): FileRec | null {
    const dir = fileData.id.slice(0, fileData.id.lastIndexOf('/') + 1);
    const low = fileData.name.toLowerCase();
    const first = named ? [(named.split(/[\\/]/).pop() || named).toLowerCase()] : [];
    for (const nm of [...first, low.replace(/\.[^.]*$/, '') + '.saf', low + '.saf']) {
      for (const i of AppState.fileNameAll.get(nm) || []) {
        const r = AppState.files[i];
        if (r?.file && r.id.slice(0, r.id.lastIndexOf('/') + 1) === dir) return r;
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
  rowsFor(saf: SafInfo | null, safNote: string, rasters: number, title?: Array<[string, string]>, inlineFiles: string[] = [], safFrom = '', atrf?: string[], texts?: Map<string, string>, targets?: string[]) {   // SXF の属性ファイルの行の HTML
    let h = '';
    // 【追加 0.578】表題欄の値 (図面名・工事名・尺度ほか)
    // 【変更 0.13941】複数行の値は「1 行目$$2 行目」で入るので、そのままは出さない (共通属性セット編 2-5)
    // 【変更 0.14151】表題欄属性の付いた図面中の文字があれば、そちらを出す (共通属性セット編 2-7)
    const shown = SxfSaf.titleRows(title || [], texts || new Map());
    for (const [k, v] of shown) h += row('表題 ' + k, v);
    if (saf) h += row('SXF 属性', '属性セット ' + saf.sets.length.toLocaleString('ja-JP') + ' 件' +
      (saf.sets.length ? ': ' + saf.sets.map(s => (s.name || '(名前なし)') + (s.figures ? ' (図形 ' + s.figures.toLocaleString('ja-JP') + ' 件)' : '')).join('、') : '') +
      (safFrom ? ' (' + safFrom + ')' : ''));   // 【追加 0.1097】書庫の中の SAF なら、どれを読んだか
    else if (safNote) h += row('SXF 属性', safNote);
    const fl = [...(saf ? saf.files : []), ...inlineFiles];   // 【追加 0.579】属性「ファイル名」
    if (fl.length) h += row('添付の参照', fl.slice(0, 10).join('、') + (fl.length > 10 ? ' ほか ' + (fl.length - 10).toLocaleString('ja-JP') + ' 件' : ''));
    if (rasters) h += row('ラスタ', rasters.toLocaleString('ja-JP') + ' 枚');
    if (saf && atrf && atrf.length) h += row('SXF 属性の対応', SxfSaf.matchText(atrf, saf.figIds || [], targets));
    return h;
  },
  // 【追加 0.14151】表題の行。図面中の文字 (表題欄属性) が表題欄の情報と違えば文字を出し、表題欄の情報も添える
  titleRows(title: Array<[string, string]>, texts: Map<string, string>): Array<[string, string]> {
    const t = new Map(texts);
    const date = t.get('作成年月日');
    if (date && !t.has('年月日')) t.set('年月日', date);
    const total = t.get('図面総数');
    const out: Array<[string, string]> = [];
    const keys = new Set(title.map(r => r[0]));
    const add = (k: string, info: string) => {
      let v = t.get(k) || '';
      if (k === '図面番号' && (v || total)) v = (v || info.split(' / ')[0]) + (total ? ' / ' + total : '');
      if (!v || (info && sameText(v, info))) out.push([k, info || v]);
      else out.push([k, v + (info ? ' (図面の文字。図面表題欄の情報は「' + info + '」)' : '')]);
    };
    for (const [k, v] of title) add(k, v.split('$$').filter(Boolean).join(' '));
    for (const k of t.keys()) if (!keys.has(k) && k !== '作成年月日' && k !== '図面総数') add(k, '');
    return out.filter(r => r[1]);
  },
  // 【追加 0.14151】ターゲット属性の指す図形識別番号 (SAF の属性と $$ATRU$$)。指される図形は、SAF に属性が無くてよい (附属書 2-4)
  targetsOf(doc: CadDocument, saf: SafInfo | null): string[] {
    const out: string[] = [];
    for (const f of saf?.attrs?.values() || []) for (const r of f.rows) if (r.name === 'ターゲット') out.push(r.value);
    for (const n of Object.keys(doc.blocks?.() || {}).concat(Object.values(doc._sxfGroupNames || {}))) {
      const a = n.includes('$$ATRU') ? SxfFeatureParser.parseAttrName(n) : null;
      if (a && a.attr === 'ターゲット') out.push(a.value);
    }
    return out;
  },
  // 【追加 0.1099】図面の $$ATRF$$ の図形識別番号と、SAF の Figure の id を照らす (附属書 属性付加機構編 3 章。MIT の SXF 読み取り (zumen) の
  //   sxf.saf-figure.missing・dropped と同じ見方)。0.1098 までは件数だけを出し、片方にしか無い図形に気付けなかった
  matchText(atrf: string[], figIds: string[], targets: string[] = []) {
    const inSaf = new Set(figIds), inDwg = new Set(atrf);
    const noSaf = [...inDwg.difference(inSaf)].filter(id => !targets.includes(id)), noDwg = [...inSaf].filter(id => id && !inDwg.has(id));
    // 識別番号を 10 個まで並べ、残りは「ほか N 件」
    const list = (a: string[]) => a.slice(0, 10).join('・') + (a.length > 10 ? ' ほか ' + (a.length - 10).toLocaleString('ja-JP') + ' 件' : '');
    let t = '図面の図形 ' + inDwg.size.toLocaleString('ja-JP') + ' 件・SAF の図形 ' + inSaf.size.toLocaleString('ja-JP') + ' 件';
    if (!noSaf.length && !noDwg.length) return t + '。図形識別番号はすべて合います';
    if (noSaf.length) t += '。⚠ SAF に無い図形識別番号: ' + list(noSaf);
    if (noDwg.length) t += '。⚠ 図面に無い図形識別番号: ' + list(noDwg);
    return t;
  },
  // 【追加 0.974】図面確認 (要件書 表 2 の定型確認) の行。読み取りで分かったもの (doc._sxfCheck) と、用紙に並べた図形 (描く側の並び) で分かるもの。
  // 誤り・注意は先頭に印を付ける。図形の多い図面でも 1 回なめるだけ
  checkRows(doc: CadDocument, seq: CadEntity[] | null) {
    const notes = [...(doc._sxfCheck || [])];
    const pl = (doc.paperLayouts() || [])[0];
    // 【追加 0.1096】AP202 の P21 は描く側が並びを作らない (定義の順に描くのは SFC だけ) ので、配置をほどいた図形で確かめる。0.1095 までは
    //   P21 では用紙外・重複・文字の大きさの確認が出なかった
    if (!seq && pl && doc._sxfCheck) seq = SxfSaf.flatten(doc);
    if (seq && pl) { try { const bg = parseInt((doc._sxfBg || '#ffffff').slice(1), 16);   // 【追加 0.14381】背景同色の確認は図面の背景色 (無ければ白) と比べる
      notes.push(...SxfCheck.afterLayout(seq, pl.paperW, pl.paperH, bg, doc.lineTypes() as Record<string, number[]>,
        [doc.entities(), ...Object.values(doc.blocks()).map(k => k.entities())], doc._sxfDup)); } catch (e) { void e; } }
    if (!notes.length) return '';
    const mark = (lv: string) => (lv === 'error' ? '✖ ' : lv === 'warn' ? '⚠ ' : '');   // 重さに合わせた印
    const bad = notes.filter(n => n.level !== 'info').length;
    let h = row('図面確認', bad ? '合わない・確かめる所 ' + bad + ' 件 (CAD 製図基準の定型確認。電子納品チェックシステムの代わりではありません)' : '定型確認で気になる所はありません');
    for (const n of notes) h += row('確認 ' + n.item, mark(n.level) + n.text);
    return h;
  },
  // 【追加 0.1096】配置 (CadInsert) をほどいた用紙の座標の図形。入れ子は 8 段まで、図形は SXF_CHECK_ENTITIES まで
  flatten(doc: CadDocument): CadEntity[] {
    const out: CadEntity[] = [], blocks = doc.blocks();
    const walk = (es: CadEntity[], d: number) => {   // 図形をブロックの中までたどって調べる (数の上限まで)
      for (const e of es) {
        if (out.length >= SXF_CHECK_ENTITIES) return;
        if (e instanceof CadInsert) {
          const b = ownEntry(blocks, e.blockName());
          if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, blocks, d), d + 1);
        } else out.push(e);
      }
    };
    walk(doc.entities(), 0);
    return out;
  },
  /*
   * 【追加 0.1100】押した図形の属性の文 (1 行ずつ)。内側のグループから外へ。ATRF は SAF の Figure の属性、ATRU は名前に書かれた属性。
   * 40 行まで
   */
  describe(g: SxfAttrGroup | null, saf: SafInfo | null): string[] {
    const out: string[] = [];
    const add = (t: string) => { if (out.length < 40 && !out.includes(t)) out.push(t); };   // 知らせを足す (同じ文は 1 度、40 件まで)
    for (let c = g; c; c = c.parent) {
      const a = c.attr;
      const head = '図形識別番号 ' + a.figId;
      // 【追加 0.13941】属性値 "$$$" は、その図形の文字の中身が値
      const val = (v: string) => v === '$$$' ? c.ents.map(e => e instanceof CadText ? e.txt : '').filter(Boolean).join(' ') || v : v;
      if (a.kind === 'ATRS') {   // 【追加 0.14151】文字そのものが属性値 (附属書 2-4-3)
        const v = val('$$$'), u = unitOf(a.unit, a.type, v);
        add(head + ' ・ ' + a.attr + ': ' + (v === '$$$' ? '(空)' : v) + (u ? ' ' + u : '') + (a.type ? ' (' + a.type + ')' : ''));
        continue;
      }
      if (a.kind === 'ATRU') {
        const u = unitOf(a.unit, a.type, a.value);
        add(head + (a.name ? ' 「' + a.name + '」' : '') + (a.attr ? ' ・ ' + a.attr + ': ' + (val(a.value) || '(空)') + (u ? ' ' + u : '') + (a.type ? ' (' + a.type + ')' : '') : ''));
        continue;
      }
      const fig = saf?.attrs ? saf.attrs.get(a.figId) : undefined;
      if (!saf) { add(head + ' ・ 属性ファイル (SAF) が見つからないので、属性は出せません'); continue; }
      if (!fig) { add(head + ' ・ SAF にこの図形識別番号がありません'); continue; }
      add(head + (fig.name ? ' 「' + fig.name + '」' : '') + ' ・ 属性 ' + fig.rows.length.toLocaleString('ja-JP') + ' 件');
      let set = '';
      for (const r of fig.rows) {
        if (r.set && r.set !== set) { set = r.set; add('［' + set + '］'); }
        add('  ' + (r.group ? r.group + ' / ' : '') + r.name + ': ' + (val(r.value) || '(空)') + (unitOf(r.unit, r.type, r.value) ? ' ' + unitOf(r.unit, r.type, r.value) : ''));
      }
    }
    return out;
  },
  // 図面を開いたときの処理。属性の欄の HTML (エスケープ済み) を返す
  async prepare(fileData: FileRec, doc: CadDocument) {
    let saf: SafInfo | null = null, note = '';
    // 【追加 0.1097】SFZ・P2Z なら、まず書庫の中の SAF (CAD 製図基準 1-5-5)。無ければ今までどおり同じフォルダ
    const ents = await SxfArchive.entries(fileData);
    const ent = ents ? SxfArchive.safEntry(ents, fileData.name, doc._sxfSafName) : null;
    if (ent) {
      const nm = fileData.name + ' の中の ' + SxfArchive.label(ent);
      if (ent.uSize > SAF_FILE_BYTES) note = nm + ' は大きすぎるため読みませんでした (' + mbText(SAF_FILE_BYTES) + ' まで)';
      else {
        try {
          saf = SxfSaf.parse(SxfSaf.decode(await SxfArchive.read(fileData, ent, SAF_FILE_BYTES)));
          SxfSaf.byDoc.set(doc, saf);
          SxfSaf.applyImages(doc, saf);
        } catch (e) { note = nm + ' を読めませんでした (' + ((e as Error).message || e) + ')'; }
      }
      return SxfSaf.rowsFor(saf, note, (doc._sxfRasters || []).filter(r => r.file).length, doc._sxfTitle, doc._sxfFiles, saf ? nm : '', doc._sxfAtrf, SxfAttrPick.titleTexts(doc), SxfSaf.targetsOf(doc, saf));
    }
    const rec = /\.(p21|sfc|sxf|sfz|p2z)$/i.test(fileData.name) ? SxfSaf.find(fileData, doc._sxfSafName) : null;
    // 【追加 0.705】大きすぎる SAF は読まずに、図面はそのまま出して理由を書く。0.701 までは大きさを見ずに全体を読み、文字列と DOM にした (0.701 のレビューの SAF の読み込み量)
    if (rec?.file && rec.file.size > SAF_FILE_BYTES) note = rec.name + ' は大きすぎるため読みませんでした (' + mbText(SAF_FILE_BYTES) + ' まで)';
    else if (rec?.file) {
      try {
        const u8 = new Uint8Array(await rec.file.arrayBuffer());
        saf = SxfSaf.parse(SxfSaf.decode(u8));
        SxfSaf.byDoc.set(doc, saf);   // 【追加 0.1100】図形を押したときに属性を引く
        SxfSaf.applyImages(doc, saf);
      } catch (e) { note = rec.name + ' を読めませんでした (' + ((e as Error).message || e) + ')'; }
    }
    return SxfSaf.rowsFor(saf, note, (doc._sxfRasters || []).filter(r => r.file).length, doc._sxfTitle, doc._sxfFiles, '', doc._sxfAtrf, SxfAttrPick.titleTexts(doc), SxfSaf.targetsOf(doc, saf));
  }
};
