// 【追加 0.11071】フォルダを開いたときに管理ファイル (XML) を読む 1 回目のなめを、rust/kernels の scan_meta.rs で行う入口。
// 0.11344 までは folder-scan.ts の rootIsLandXml・xmlSkimUnused・xmlKeptByPlace・xmlLeafNamesFile・stripXmlDeclEncoding と、DOMParser の木を
// なめる所 (tests/unit/ref/folder-scan-ts/pass1.ts)。DOM は、後の走査で使う XML と、読めなかった XML (理由の字) だけ作る。
// 部品はフォルダを開くごとに起こす (openKernels。会がフォルダの間で混ざらず、大きな XML で共有の部品が膨らまない)
import { openKernels, takeResult, type Placed } from '../../common/wasm/kernels';
import { xmlErrorText, xmlParserError } from '../../common/text/xml-error';
import { GROUP_SPECS } from './file-kinds';

/* 長さ (u32) を前に付けて UTF-16 の字を並べる (scan_meta.rs の unpack) */
function packU16(strs: string[]): Uint8Array {
  let n = 0;
  for (const s of strs) n += 2 + s.length;
  const a = new Uint16Array(n);
  let i = 0;
  for (const s of strs) {
    a[i++] = s.length >>> 16; a[i++] = s.length & 0xFFFF;
    for (let k = 0; k < s.length; k++) a[i++] = s.charCodeAt(k);
  }
  return new Uint8Array(a.buffer);
}
/* 管理ファイルに書かれた 1 ファイルの記載 (順・管理番号・日付) */
export interface XmlOrder { xml: string; rec: number; child: number; profile: string; serial: number | null; serialTag: string; day: number | null; dateTag: string; dateRaw: string; dup: boolean }
export interface MetaXmlFile { name: string; customPath?: string; xmlRoot?: string; scanIdx?: number; xmlProfile?: number }   // 管理ファイル 1 つ (scanIdx は部品の中の番号、xmlProfile は順序の決まりの番号)
interface Read { land?: 1; skim?: string; broken?: 1; root?: string; used?: boolean; idx?: number; profile?: number }   // 部品が XML を読んだ結果 (LandXML か・壊れていたか・根の要素・番号)

/* 1 回目のなめの会。names は成果品の全ファイルの名前 (f.name)、skimChars は XML_META_SKIM_CHARS */
export function metaScan(names: string[], skimChars: number) {
  const k = openKernels();
  const call = <T>(f: (put: (b: Uint8Array) => Placed) => T): T => {   // バイト列を部品のメモリーに置いて f を呼び、終わったら置いた所を返す
    const placed: Placed[] = [];
    try {
      return f(b => { const ptr = k.alloc8(b.length) >>> 0; new Uint8Array(k.memory.buffer, ptr, b.length).set(b); const p = { ptr, len: b.length }; placed.push(p); return p; });
    } finally { for (const p of placed) k.free8(p.ptr, p.len); }
  };
  const id = call(put => { const b = put(packU16(names)); return k.scan_begin(b.ptr, b.len / 2, skimChars); });
  // 【追加 0.11091】分類の定義 (GROUP_SPECS) を部品に渡す (記録から分類を引く所が部品に移ったため。表は file-kinds.ts の 1 か所のまま)
  call(put => { const b = put(packU16(Object.entries(GROUP_SPECS).map(([key, sp]) => key + '\u0002' + sp.folders.join('\u0001') + '\u0002' + sp.levels.map(l => l.tags.join('\u0001')).join('\u0003')))); return k.scan_specs(id, b.ptr, b.len / 2); });
  const clean = () => { if (k.scan_clean(id) < 0) throw new Error('scan_clean'); return new TextDecoder('utf-16le', { ignoreBOM: true }).decode(takeResult(k)); };   // 部品がそろえた文字を取り出す
  return {
    /* XML 1 つ。xmlRoot を付け、後の走査で使うものには scanIdx・xmlProfile を付ける。読めなければ投げる */
    xml(f: MetaXmlFile, text: string): void {
      const r = call(put => {
        const b = put(packU16([String(f.customPath || f.name), f.name, text]));
        if (k.scan_xml(id, b.ptr, b.len / 2) !== 0) throw new Error('scan_xml');
        return JSON.parse(new TextDecoder().decode(takeResult(k))) as Read;
      });
      if (r.land) { f.xmlRoot = 'LandXML'; return; }   // 【追加 0.4001】LandXML は管理ファイルでないので DOM にしない
      if (r.skim !== undefined) { f.xmlRoot = r.skim; return; }   // 【追加 0.5491】後で使わないと文字だけで分かる大きめの XML
      if (r.broken) {
        const perr = xmlParserError(new DOMParser().parseFromString(clean(), 'text/xml'));
        throw new Error('XML構文エラー' + (perr ? ': ' + xmlErrorText(perr) : ''));
      }
      f.xmlRoot = r.root;
      if (r.used) { f.scanIdx = r.idx; f.xmlProfile = r.profile; }   // 【追加 0.11072】後の走査が使う XML の番号と、管理 XML の種類 (XML_PROFILES の番号。無ければ -1)
      // 【変更 0.11241】後の走査で使う XML も DOM にしない (読みは部品が持つ XML で行う。DOM は読めなかった XML の理由の字を出すときだけ)
    },
    /* 【追加 0.11072】後の走査が使う XML の項目 (extractFolderItems)。deep は全体情報 (INDEX_ など) の深い項目まで */
    items(f: MetaXmlFile, deep: boolean): { tag: string; value: string; isRef: false; group?: string }[] {
      return call(() => {
        if (f.scanIdx === undefined || k.scan_items(id, f.scanIdx, deep ? 1 : 0) !== 0) throw new Error('scan_items');
        return (JSON.parse(new TextDecoder().decode(takeResult(k))) as [string, string, string?][]).map(([tag, value, group]) => group === undefined ? { tag, value, isRef: false as const } : { tag, value, isRef: false as const, group });
      });
    },
    /* 【追加 0.11091】「.」を含む葉 (後の走査が見るもの)。no は全部の葉の中での位置 (DOM の葉の並びと同じ) */
    leaves(f: MetaXmlFile): { no: number; tag: string; text: string }[] {
      return call(() => {
        if (f.scanIdx === undefined || k.scan_leaves(id, f.scanIdx) !== 0) throw new Error('scan_leaves');
        return (JSON.parse(new TextDecoder().decode(takeResult(k))) as [number, string, string][]).map(([no, tag, text]) => ({ no, tag, text }));
      });
    },
    /* 【追加 0.11091】葉の記録 (findRecordNode と、その項目・分類・要素の数)。rec は記録の節の番号 (0 = 文書)。【追加 0.12054】要素が max 個を超える記録は、項目と分類を作らない (items は空、group は null) */
    record(f: MetaXmlFile, leafNo: number, folderLower: string, actual: string, max = 0xFFFFFFFF): { rec: number; n: number; items: { tag: string; value: string; isRef: boolean }[]; group: { key: string; values: string[] } | null } {
      return call(put => {
        const b = put(packU16([folderLower, actual]));
        if (f.scanIdx === undefined || k.scan_record(id, f.scanIdx, leafNo, b.ptr, b.len / 2, max) !== 0) throw new Error('scan_record');
        const r = JSON.parse(new TextDecoder().decode(takeResult(k)));
        r.items = (r.items as [string, string, number][]).map(([tag, value, isRef]) => ({ tag, value, isRef: isRef === 1 }));
        return r;
      });
    },
    /* 【追加 0.11241】全体の管理ファイル (INDEX_C.XML など) の工事名称・発注者・受注者・工期・住所 (projectInfo) と、ツリーの根の名前 (無ければ null) */
    info(f: MetaXmlFile): { name: string; nameLabel: string; orderer: string; contractor: string; no: string; year: string; start: string; end: string; place: string; rootName: string | null } {
      return call(() => {
        if (f.scanIdx === undefined || k.scan_info(id, f.scanIdx) !== 0) throw new Error('scan_info');
        return JSON.parse(new TextDecoder().decode(takeResult(k)));
      });
    },
    /* 【追加 0.11231】ファイル名の葉 (leafNo) の記載を、管理 XML の種類 (f.xmlProfile) の表に従って集める。集めたら true。
     *  xml は XML の相対パス (小文字)・xmlDir は XML のあるフォルダ (小文字・末尾 /)・fileKey は実ファイルのパス (小文字) */
    note(f: MetaXmlFile, leafNo: number, xml: string, xmlDir: string, fileKey: string): boolean {
      return call(put => {
        const b = put(packU16([xml, xmlDir, fileKey]));
        if (f.scanIdx === undefined || f.xmlProfile === undefined || f.xmlProfile < 0) throw new Error('scan_note');
        const r = k.scan_note(id, f.scanIdx, leafNo, f.xmlProfile, b.ptr, b.len / 2);
        if (r < 0) throw new Error('scan_note');
        return r === 1;
      });
    },
    /* 【追加 0.11231】集めた記載 (実ファイルのパス (小文字) ごと) */
    orders(): Map<string, XmlOrder> {
      const m = new Map<string, XmlOrder>();
      if (k.scan_orders(id) !== 0) throw new Error('scan_orders');
      for (const [key, xml, rec, child, profile, serial, serialTag, day, dateTag, dateRaw, dup] of JSON.parse(new TextDecoder().decode(takeResult(k))) as [string, string, number, number, string, number | null, string, number | null, string, string, number][])
        m.set(key, { xml, rec, child, profile, serial, serialTag, day, dateTag, dateRaw, dup: dup === 1 });
      return m;
    },
    /* 【追加 0.11151】記録 (rec は record の rec) の表題・種類 (extractSmartLabel) */
    smart(f: MetaXmlFile, rec: number, actual: string): { type: string; title: string; full: string } {
      return call(put => {
        const b = put(packU16([actual]));
        if (f.scanIdx === undefined || k.scan_smart(id, f.scanIdx, rec, b.ptr, b.len / 2) !== 0) throw new Error('scan_smart');
        return JSON.parse(new TextDecoder().decode(takeResult(k)));
      });
    },
    /* 【追加 0.11091】記録の付く先を選ぶとき (pick) の手掛かり (記録の中の、フォルダの名前を書いた葉) */
    hints(f: MetaXmlFile, rec: number): string[] {
      return call(() => {
        if (f.scanIdx === undefined || k.scan_hints(id, f.scanIdx, rec) !== 0) throw new Error('scan_hints');
        return JSON.parse(new TextDecoder().decode(takeResult(k))) as string[];
      });
    },
    /* 【追加 0.11341】成果品の全ファイルの表 (pick が使う)。lp はパス (customPath || name) の小文字、nameLower は名前の小文字、delivery は成果品の番号、path は元の大文字・小文字のパス (【変更 0.11351】)。順は filesArray と同じ */
    files(list: { lp: string; nameLower: string; delivery: number; path: string }[]): void {
      call(put => { const b = put(packU16(list.flatMap(f => [f.lp, f.nameLower, String(f.delivery), f.path]))); if (k.scan_files(id, b.ptr, b.len / 2) !== 0) throw new Error('scan_files'); });
    },
    /* 【追加 0.11341】同じ名前のファイルから記録の付く先を選ぶ (pickXmlTargetHints)。ファイルの番号 (files の順)。名前の合うファイルが無ければ -2、選べなければ -1 */
    pick(f: MetaXmlFile, rec: number, a: { nameLower: string; rel: string; xmlDirLower: string; folderLower: string; delivery: number; multi: boolean }): number {
      return call(put => {
        const b = put(packU16([a.nameLower, a.rel, a.xmlDirLower, a.folderLower, String(a.delivery), a.multi ? '1' : '0']));
        if (f.scanIdx === undefined) throw new Error('scan_pick');
        const r = k.scan_pick(id, f.scanIdx, rec, b.ptr, b.len / 2);
        if (r < -2) throw new Error('scan_pick');
        return r;
      });
    },
    /* 【追加 0.11351】選んだファイルに、この記録を付けるか。近い XML の記録が先に付いていれば false。strong はファイル名を書いた項目か。管理ファイルごとの「書かれたファイルが見つかったフォルダ」の数えも兼ねる */
    claim(file: number, strong: boolean, xmlKey: string, xmlDirLower: string): boolean {
      return call(put => { const b = put(packU16([xmlKey, xmlDirLower])); const r = k.scan_claim(id, file, strong ? 1 : 0, b.ptr, b.len / 2); if (r < 0) throw new Error('scan_claim'); return r === 0; });
    },
    /* 【追加 0.11351】無いファイルの行の置き場 (名前と、元の大文字・小文字のパス)。同じ場所に実在のファイルや別の行があれば null。rel は記録の値 (区切りは /) */
    phantom(xmlKey: string, xmlDir: string, rel: string): { name: string; path: string } | null {
      return call(put => {
        const b = put(packU16([xmlKey, xmlDir, rel]));
        if (k.scan_phantom(id, b.ptr, b.len / 2) !== 0) throw new Error('scan_phantom');
        return JSON.parse(new TextDecoder().decode(takeResult(k)));
      });
    },
    /* 管理ファイルに書かれたフォルダ (開いたフォルダからの道筋の小文字) と日本語名。順はツリーの順 */
    folders(): Record<string, { order: number; jpName: string }> {
      if (k.scan_folders(id) !== 0) throw new Error('scan_folders');
      const out: Record<string, { order: number; jpName: string }> = Object.create(null);   // 名前が constructor などのフォルダを、書かれていないのに有ると読まない
      (JSON.parse(new TextDecoder().decode(takeResult(k))) as [string, string][]).forEach(([key, jpName], i) => { out[key] = { order: i + 1, jpName }; });
      return out;
    },
    end() { k.scan_end(id); },   // 部品の中の物を放す
  };
}
