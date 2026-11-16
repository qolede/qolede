// 【追加 0.842】形式の判定と、規格・形式の区分との照合 (改良案 V1)。
// 判定は中身 (先頭のバイトと ZIP の中の名前) で行う。拡張子は食い違いを知らせるのにだけ使う。
// 形式名・規格・区分の文言は対応形式の一覧 (QD_FORMATS・QD_FORMAT_STD。正本は docs/format-catalog.md) から引く。
// ここに文言を持たないので、一覧を直せば表示も直る。区分は事実の列挙にとどめ、適合を断定しない。
import { ignored } from '../common/ignore';
import { FORMAT_SNIFF_BYTES } from '../common/limits';
import { fileOf } from './02-file-rec';
import { PdfFacts } from './15-pdf-facts';   // 【追加 0.843】
import type { FileRec } from './02-file-rec';

export interface FormatResult {
  key: string;          // 判定キー (QD_FORMAT_STD の key と同じ名前。表に無いものもある)
  label: string;        // 判定した形式の名前 (例 PDF 1.7、PNG)
  ext: string;          // 一覧で引く代表の拡張子
  spec: string;         // 規格・仕様 (一覧から)
  level: string;        // 標準・候補・対象外・未確認
  why: string;          // 区分の理由
  mismatch: string;     // 拡張子と中身が食い違うときの文
  byContent: boolean;   // 中身で決めたか (偽なら拡張子から一覧を引いただけ)
}


// 判定キー → 名前と、一覧で引く拡張子と、その形式として扱う拡張子の並び (食い違いを見るため)
const KINDS: Record<string, { label: string; ext: string; exts: string[] }> = {
  pdf: { label: 'PDF', ext: 'pdf', exts: ['pdf'] },
  docx: { label: 'Word 文書 (OOXML)', ext: 'docx', exts: ['docx', 'docm', 'dotx', 'dotm'] },
  xlsx: { label: 'Excel ブック (OOXML)', ext: 'xlsx', exts: ['xlsx', 'xlsm', 'xltx', 'xltm'] },
  pptx: { label: 'PowerPoint (OOXML)', ext: 'pptx', exts: ['pptx', 'pptm', 'potx', 'potm', 'ppsx', 'ppsm'] },
  odt: { label: 'OpenDocument テキスト', ext: 'odt', exts: ['odt', 'ott'] },
  ods: { label: 'OpenDocument スプレッドシート', ext: 'ods', exts: ['ods', 'ots'] },
  odp: { label: 'OpenDocument プレゼンテーション', ext: 'odp', exts: ['odp', 'otp'] },
  jp2: { label: 'JPEG 2000', ext: 'jp2', exts: ['jp2', 'j2k', 'j2c', 'jpx', 'jpf', 'jpc'] },
  png: { label: 'PNG', ext: 'png', exts: ['png', 'apng'] },
  jpeg: { label: 'JPEG', ext: 'jpg', exts: ['jpg', 'jpeg', 'jpe', 'jfif', 'jif', 'pjpeg', 'pjp'] },
  gif: { label: 'GIF', ext: 'gif', exts: ['gif'] },
  tiff: { label: 'TIFF', ext: 'tif', exts: ['tif', 'tiff'] },
  bmp: { label: 'BMP', ext: 'bmp', exts: ['bmp'] },
  webp: { label: 'WebP', ext: 'webp', exts: ['webp'] },
  mp3: { label: 'MP3', ext: 'mp3', exts: ['mp3'] },
  wav: { label: 'WAVE', ext: 'wav', exts: ['wav', 'wave'] },
  mp4: { label: 'MPEG-4 (MP4)', ext: 'mp4', exts: ['mp4', 'm4v', 'm4a', 'mov', '3gp'] },
  mpeg2: { label: 'MPEG-2', ext: 'mpg', exts: ['mpg', 'mpeg', 'mts', 'm2ts', 'ts'] },
  'ole-office': { label: 'Office 97-2003 (OLE 複合ファイル)', ext: 'doc', exts: ['doc', 'dot', 'xls', 'xlt', 'ppt', 'pps', 'pot', 'jtd', 'jtt', 'msg'] },
  jtd: { label: '一太郎文書', ext: 'jtd', exts: ['jtd', 'jtt', 'jtdc', 'jttc'] },
  p21: { label: 'SXF P21 (STEP 物理ファイル)', ext: 'p21', exts: ['p21', 'stp', 'step', 'ifc'] },
  zip: { label: 'ZIP 書庫', ext: 'zip', exts: ['zip', 'sfz', 'p2z', 'kmz', 'dwfx', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'ott', 'ots'] }
};

const ascii = (u8: Uint8Array, from: number, len: number) => {
  let s = '';
  for (let i = from; i < from + len && i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return s;
};
const has = (u8: Uint8Array, text: string) => ascii(u8, 0, u8.length).indexOf(text) >= 0;

export const FormatId = {
  cache: new WeakMap<Blob, FormatResult | null>(),
  // 中身から判定キーと、詳しい名前 (PDF の版など) を決める。決められなければ null
  sniff(u8: Uint8Array, ext: string): { key: string; label?: string } | null {
    const a4 = ascii(u8, 0, 4), a8 = ascii(u8, 0, 8);
    const pdfAt = ascii(u8, 0, 1024).indexOf('%PDF-');
    if (pdfAt >= 0) {
      const m = /^%PDF-(\d)\.(\d)/.exec(ascii(u8, pdfAt, 8));
      const ver = m ? m[1] + '.' + m[2] : '';
      const key = !m ? 'pdf-old' : (+m[1] >= 2 ? 'pdf-2.0' : (+m[2] >= 7 ? 'pdf-1.7' : 'pdf-old'));
      return { key, label: 'PDF' + (ver ? ' ' + ver : '') };
    }
    if (u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) return { key: 'jpeg' };
    if (a8 === '\x89PNG\r\n\x1a\n') return { key: 'png' };
    if (a4 === 'GIF8') return { key: 'gif' };
    if (a4 === 'II*\0' || a4 === 'MM\0*') return { key: 'tiff' };
    if (ascii(u8, 4, 8) === 'jP  \r\n\x87\n' || (u8[0] === 0xFF && u8[1] === 0x4F && u8[2] === 0xFF && u8[3] === 0x51)) return { key: 'jp2' };
    if (a4 === 'RIFF' && ascii(u8, 8, 4) === 'WEBP') return { key: 'webp' };
    if (a4 === 'RIFF' && ascii(u8, 8, 4) === 'WAVE') return { key: 'wav' };
    if (ascii(u8, 0, 2) === 'BM') return { key: 'bmp' };
    if (ascii(u8, 0, 3) === 'ID3' || (u8[0] === 0xFF && (u8[1] & 0xE0) === 0xE0 && ['mp3'].includes(ext))) return { key: 'mp3' };
    if (ascii(u8, 4, 4) === 'ftyp') {
      const brand = ascii(u8, 8, 4);
      if (/^(heic|heix|hevc|mif1|msf1|avif|avis)$/.test(brand)) return null;   // HEIF・AVIF は一覧の区分に無い (一覧の名前だけ引く)
      return { key: 'mp4', label: 'MPEG-4 系 (' + brand.trim() + ')' };
    }
    if (u8[0] === 0 && u8[1] === 0 && u8[2] === 1 && u8[3] === 0xBA) return { key: 'mpeg2', label: 'MPEG-2 (プログラムストリーム)' };
    if (u8[0] === 0x47 && u8[188] === 0x47 && u8[376] === 0x47) return { key: 'mpeg2', label: 'MPEG-2 (トランスポートストリーム)' };
    if (a8 === '\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1') {
      if (/^(jtd|jtt)$/.test(ext)) return { key: 'jtd' };
      return { key: 'ole-office' };
    }
    if (ascii(u8, 0, 12) === 'ISO-10303-21') return { key: 'p21' };
    if (a4 === 'PK\x03\x04') {
      if (has(u8, 'mimetypeapplication/vnd.oasis.opendocument.text')) return { key: 'odt' };
      if (has(u8, 'mimetypeapplication/vnd.oasis.opendocument.spreadsheet')) return { key: 'ods' };
      if (has(u8, 'mimetypeapplication/vnd.oasis.opendocument.presentation')) return { key: 'odp' };
      if (has(u8, '[Content_Types].xml') || has(u8, '_rels/.rels')) {
        if (has(u8, 'word/')) return { key: 'docx' };
        if (has(u8, 'xl/')) return { key: 'xlsx' };
        if (has(u8, 'ppt/')) return { key: 'pptx' };
      }
      return { key: 'zip' };
    }
    return null;
  },
  // 一覧 (QD_FORMATS) から拡張子で行を引く
  row(ext: string) {
    try {
      for (const g of QD_FORMATS) for (const r of g.rows) if (r.ext.includes(ext)) return r;
    } catch (e) { ignored('起動画面のスクリプトが無い (試験など) ときは一覧なし', e); }
    return null;
  },
  std(key: string) {
    try { return QD_FORMAT_STD.find(r => r.key === key) || null; } catch (e) { ignored('一覧なし', e); return null; }
  },
  // 【追加 0.867】軽い判定 (light) の覚え。PDF/A の申告を見ていないので、開いたときの判定 (cache) とは分ける
  lightCache: new WeakMap<Blob, FormatResult | null>(),
  // light: 先頭と ZIP の目次だけを見る (PDF/A の申告は探さない)。フォルダの集計 (FormatSummary) が使う
  async detect(fd: FileRec, opts: { light?: boolean } = {}): Promise<FormatResult | null> {
    if (!fd || !fd.file) return null;
    const file = fileOf(fd);
    if (FormatId.cache.has(file)) return FormatId.cache.get(file) || null;
    if (opts.light && FormatId.lightCache.has(file)) return FormatId.lightCache.get(file) || null;
    const ext = (fd.name.split('.').pop() || '').toLowerCase();
    let res: FormatResult | null = null;
    try {
      const u8 = new Uint8Array(await file.slice(0, FORMAT_SNIFF_BYTES).arrayBuffer());
      let s = FormatId.sniff(u8, ext);
      // ZIP で、先頭に部品の名前が見つからなかったときは、末尾の目次 (中央ディレクトリ) の名前を見る
      if (s && s.key === 'zip' && file.size > FORMAT_SNIFF_BYTES) {
        const tail = new Uint8Array(await file.slice(Math.max(0, file.size - FORMAT_SNIFF_BYTES)).arrayBuffer());
        const both = new Uint8Array(u8.length + tail.length);
        both.set(u8, 0);
        both.set(tail, u8.length);
        s = FormatId.sniff(both, ext) || s;
      }
      // 【追加 0.843】PDF は PDF/A の申告を見る (申告があれば、その区分にする。適合は調べない)
      if (s && /^pdf-/.test(s.key) && !opts.light) {
        const pf = await PdfFacts.inspect(file);
        const m = pf && /^PDF\/A-(\d)/.exec(pf.pdfa);
        if (pf && m) s = { key: 'pdf-a' + m[1], label: (s.label || 'PDF') + ' (' + pf.pdfa + ' を申告)' };
      }
      const base = s ? s.key.replace(/^pdf-.*/, 'pdf') : '';
      const kind = s ? KINDS[base] : null;
      const repExt = kind ? kind.ext : ext;
      const row = FormatId.row(kind && FormatId.row(ext) && kind.exts.includes(ext) ? ext : repExt) || FormatId.row(ext);
      const st = s ? FormatId.std(s.key) : null;
      const label = (s && s.label) || (kind ? kind.label : (row ? row.name : ''));
      // 拡張子との食い違い: 中身で決めた形式の拡張子の並びに、今の拡張子が無いとき (ZIP の器は食い違いにしない)
      let mismatch = '';
      if (kind && base !== 'zip' && ext && !kind.exts.includes(ext)) mismatch = '拡張子は ' + ext + ' ですが、中身は ' + label + ' です';
      res = {
        key: s ? s.key : '', label, ext: repExt, spec: row ? row.spec : '',
        level: st ? st.level : (label ? '対象外' : ''),
        why: st ? st.why + ' (' + st.source + ')' : (label ? '一覧に無い形式' : ''),
        mismatch, byContent: !!s
      };
      if (!label) res = null;
    } catch (e) { ignored('読めないときは判定なし', e); res = null; }
    if (opts.light) FormatId.lightCache.set(file, res); else FormatId.cache.set(file, res);
    return res;
  },
  badgeClass(level: string) { return level === '標準' ? 'std' : level === '候補' ? 'cand' : level === '未確認' ? 'unk' : 'out'; },
  levelText(level: string) { return level === '標準' ? '標準的フォーマット' : level === '候補' ? '標準的フォーマット候補' : level === '未確認' ? '区分は未確認' : '一覧に無い形式'; }
};
