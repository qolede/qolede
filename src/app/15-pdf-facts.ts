// 【追加 0.843】PDF の簡易な確かめ (改良案 V2)。PDF/A の申告・PDF の版・暗号化・フォントの埋め込みの印・外を参照する動作を、
// ファイルの文字をそのまま探して並べる。完全な検証はしない。「適合」とは書かず、見つかった事実だけを出す。
// 圧縮された部分 (オブジェクトストリーム) の中は読まないので、そこにしか無いものは「見つからない」になる。その旨も出す。
// 大きなファイルは先頭と末尾だけを読む (PDF_FACTS_SCAN_BYTES)。読んだ範囲も出す。
import { ignored } from '../common/ignore';
import { InitialFit } from './00-view-prefs';   // 【追加 0.924】
import { PDF_FACTS_SCAN_BYTES, PDF_PAGE_HEAD_BYTES, PDF_PAGE_TAIL_BYTES } from '../common/limits';

export interface PdfFacts {
  version: string;        // 見出しの版 (1.7 など)
  pdfa: string;           // PDF/A の申告 (例 PDF/A-2B)。無ければ ''
  encrypted: boolean;     // /Encrypt が見つかった
  fontFiles: number;      // /FontFile・/FontFile2・/FontFile3 の数 (埋め込みの印)
  fonts: number;          // /Type /Font の数
  external: string[];     // 動作 (/S /Launch・/GoToR・/GoToE・/URI・/SubmitForm・/ImportData・/JavaScript・/RichMedia) で見つかったもの
  auto: string[];         // 【追加 0.901】開いたとき・操作のときに自動で動く指定 (OpenAction・AA) で見つかったもの
  embedded: boolean;      // 【追加 0.901】埋め込みファイル (/EmbeddedFile・/EmbeddedFiles) がある
  whole: boolean;         // ファイル全体を読んだか (偽なら先頭と末尾だけ)
  compressed: boolean;    // オブジェクトストリーム (/ObjStm) がある (中は読んでいない)
}

// 【変更 0.873】TextDecoder で文字列にする。0.872 までは 32 KB ごとに配列にしてから String.fromCharCode に渡し、32 MB の PDF で
// 画面が 1 秒ほど固まった (0.848 のレビュー A7)。latin1 の名前は windows-1252 として読まれ、0x80〜0x9F の字だけ違うが、探すのは ASCII の語だけ
const latin1 = (u8: Uint8Array) => new TextDecoder('latin1').decode(u8);
const count = (s: string, re: RegExp) => (s.match(re) || []).length;

export const PdfFacts = {
  cache: new WeakMap<Blob, PdfFacts | null>(),
  // 文字列から事実を拾う (試験で直接呼ぶ)
  scan(s0: string, whole: boolean): PdfFacts {
    // 【修正 0.901】名前の # 書き (/#55RI は /URI と同じ意味) を戻してから探す (0.877 のレビューの S4)。0.900 までは素通りした。
    // 戻すのは名前 (/ で始まる語) の中だけ。文字列やストリームの中の # には触らない
    const s = s0.replace(/\/[^\s/<>[\](){}%]*#[^\s/<>[\](){}%]*/g, m => m.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
    const v = /%PDF-(\d\.\d)/.exec(s.slice(0, 1024));
    // XMP の pdfaid:part と pdfaid:conformance (属性の形と要素の形の両方)
    const part = /pdfaid:part\s*=\s*["'](\d)["']|<pdfaid:part>\s*(\d)\s*</.exec(s);
    const conf = /pdfaid:conformance\s*=\s*["']([A-Za-z])["']|<pdfaid:conformance>\s*([A-Za-z])\s*</.exec(s);
    const p = part ? (part[1] || part[2]) : '';
    const c = conf ? (conf[1] || conf[2]).toUpperCase() : '';
    const external: string[] = [];
    // 【変更 0.901】JavaScript・GoToE (埋め込みファイルへ移る)・RichMedia も拾う (S4)。JavaScript は /S /JavaScript のほか、スクリプトの本体 (/JS) と
    // 名前の木 (/Names の /JavaScript) でも見つける。/JS は後ろに文字列・16 進・参照が続く形だけ (圧縮されていないバイト列の偶然の一致を避ける)
    for (const k of ['Launch', 'GoToR', 'GoToE', 'URI', 'SubmitForm', 'ImportData', 'JavaScript', 'RichMedia']) {
      if (new RegExp('/S\\s*/' + k + (k === 'RichMedia' ? '' : '\\b')).test(s)) external.push(k);
    }
    if (!external.includes('JavaScript') && /\/JS\s*(?:\(|<|\d+\s+\d+\s+R\b)|\/JavaScript\s*(?:<<|\d+\s+\d+\s+R\b)/.test(s)) external.push('JavaScript');
    if (!external.includes('RichMedia') && /\/Subtype\s*\/RichMedia\b/.test(s)) external.push('RichMedia');
    // 【追加 0.901】自動で動く指定 (S4)。OpenAction は、行き先 (配列。「1 ページ目を全体表示で開く」など、よくある害の無い指定) は数えず、
    // 動作の辞書か参照のときだけ拾う。AA (追加の動作) も辞書か参照が続く形だけ
    const auto: string[] = [];
    if (/\/OpenAction\s*(?:<<|\d+\s+\d+\s+R\b)/.test(s)) auto.push('OpenAction');
    if (/\/AA\s*(?:<<|\d+\s+\d+\s+R\b)/.test(s)) auto.push('AA');
    return {
      version: v ? v[1] : '',
      pdfa: p ? 'PDF/A-' + p + c : '',
      encrypted: /\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(s),
      fontFiles: count(s, /\/FontFile[23]?\b/g),
      fonts: count(s, /\/Type\s*\/Font\b/g),
      external,
      auto,
      embedded: /\/EmbeddedFiles?\b/.test(s),
      whole,
      compressed: /\/Type\s*\/ObjStm\b/.test(s)
    };
  },
  async inspect(file: Blob): Promise<PdfFacts | null> {
    if (PdfFacts.cache.has(file)) return PdfFacts.cache.get(file) || null;
    let r: PdfFacts | null = null;
    try {
      const whole = file.size <= PDF_FACTS_SCAN_BYTES;
      const half = Math.floor(PDF_FACTS_SCAN_BYTES / 2);
      const s = whole ? latin1(new Uint8Array(await file.arrayBuffer()))
        : latin1(new Uint8Array(await file.slice(0, half).arrayBuffer())) + '\n' + latin1(new Uint8Array(await file.slice(file.size - half).arrayBuffer()));
      if (/%PDF-/.test(s.slice(0, 1024))) r = PdfFacts.scan(s, whole);
    } catch (e) { ignored('読めないときは出さない', e); }
    PdfFacts.cache.set(file, r);
    return r;
  },
  // 【追加 0.921】1 ページ目の見た目の大きさ (pt。/Rotate が 90・270 なら幅と高さを入れ替える)。標準PDFを「全体」で開くときに、
  // Edge の PDF ビューワーが #view=Fit を読まないため、幅に合わせる (FitH) か高さに合わせる (FitV) かを決めるのに使う。
  // 先頭の PAGE_HEAD_BYTES (と末尾の PAGE_TAIL_BYTES) だけを文字のまま探す。圧縮された部分にしか無いなど、見つからなければ null
  // 【修正 0.924】ページの木 (/Root → /Pages → /Kids の先頭) をたどって、表示の順で 1 ページ目のものを使う。0.923 までは
  // ファイルの中で最初に現れる /Type /Page を使ったので、2 ページ目以降が先に書かれた PDF では別のページの大きさで決めた
  // (0.921 のレビューの 921-02)。/MediaBox・/Rotate は親の /Pages から受け継ぐ形も読む。木をたどれないときは、
  // ページが 1 つしか見つからない場合だけそのページを使い、ほかは null (呼ぶ側は高さに合わせる)
  PAGE_HEAD_BYTES: PDF_PAGE_HEAD_BYTES,
  PAGE_TAIL_BYTES: PDF_PAGE_TAIL_BYTES,
  pageSizeOf(s: string): { w: number; h: number } | null {
    const box = (t: string) => {
      const m = /\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/.exec(t);
      if (!m) return null;
      const w = Math.abs(+m[3] - +m[1]), h = Math.abs(+m[4] - +m[2]);
      return w > 0 && h > 0 && isFinite(w) && isFinite(h) ? { w, h } : null;
    };
    const rotOf = (t: string) => { const r = /\/Rotate\s+(-?\d+)/.exec(t); return r ? ((+r[1] % 360) + 360) % 360 : null; };
    // 番号 n・世代 g のオブジェクトの中身 (obj から endobj まで)。追記で同じ番号が何度も出るときは、後ろ (新しい方) を使う
    const objOf = (n: string, g: string) => {
      const re = new RegExp('(?:^|[^0-9])' + n + '\\s+' + g + '\\s+obj\\b', 'g');
      let m: RegExpExecArray | null, at = -1;
      while ((m = re.exec(s))) at = m.index;
      if (at < 0) return null;
      const end = s.indexOf('endobj', at);
      return s.slice(at, end >= 0 ? end : at + 65536);
    };
    // 辞書の中で key が指す参照 (n g R) の最初のもの
    const refOf = (t: string, key: string) => {
      const m = new RegExp('/' + key + '\\s*(\\[\\s*)?(\\d+)\\s+(\\d+)\\s+R').exec(t);
      return m ? [m[2], m[3]] as [string, string] : null;
    };
    const isType = (t: string, name: string) => new RegExp('/Type\\s*/' + name + '(?![a-zA-Z])').test(t);
    const shape = (size: { w: number; h: number } | null, rot: number | null) =>
      !size ? null : rot === 90 || rot === 270 ? { w: size.h, h: size.w } : size;
    // ページの木の根 (/Pages) を探す: 末尾の /Root (trailer か xref ストリームの辞書) の /Pages、無ければ /Type /Catalog の /Pages
    let rootRef: [string, string] | null = null;
    { const re = /\/Root\s+(\d+)\s+(\d+)\s+R/g; let m: RegExpExecArray | null; while ((m = re.exec(s))) rootRef = [m[1], m[2]]; }
    let catalog = rootRef ? objOf(rootRef[0], rootRef[1]) : null;
    if (!catalog) { const c = /\/Type\s*\/Catalog(?![a-zA-Z])/.exec(s); if (c) { const st = s.lastIndexOf('obj', c.index); const en = s.indexOf('endobj', c.index); catalog = s.slice(st >= 0 ? st : c.index, en >= 0 ? en : c.index + 4096); } }
    const pagesRef = catalog ? refOf(catalog, 'Pages') : null;
    if (pagesRef) {
      // 根から /Kids の先頭をたどる。/MediaBox・/Rotate は下の段にあれば上書き (受け継ぎ)。輪や深すぎる木は諦める
      let ref: [string, string] | null = pagesRef, size: { w: number; h: number } | null = null, rot: number | null = null;
      for (let depth = 0; ref && depth < 64; depth++) {
        const o = objOf(ref[0], ref[1]);
        if (!o) return null;   // 圧縮された部分か、読んでいない所にある
        // 子の /Kids の配列より前の部分 (自分の辞書の値) から /MediaBox・/Rotate を読む
        size = box(o.replace(/\/Kids\s*\[[^\]]*\]/, '')) || size;
        const r = rotOf(o); if (r !== null) rot = r;
        if (isType(o, 'Page')) return shape(size, rot);
        if (!isType(o, 'Pages')) return null;
        ref = refOf(o, 'Kids');
      }
      return null;
    }
    // 木が見つからないとき (断片だけのとき): ページが 1 つだけなら、そのページと親から読む
    const pages = s.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
    if (!pages || pages.length !== 1) return null;
    const page = /\/Type\s*\/Page(?![a-zA-Z])/.exec(s)!;
    const start = s.lastIndexOf('obj', page.index), end = s.indexOf('endobj', page.index);
    let obj: string | null = s.slice(start >= 0 ? start : page.index, end >= 0 ? end : page.index + 4096);
    let size: { w: number; h: number } | null = null, rot: number | null = null;
    for (let depth = 0; obj && depth < 64; depth++) {
      if (!size) size = box(obj.replace(/\/Kids\s*\[[^\]]*\]/, ''));
      if (rot === null) rot = rotOf(obj);
      if (size && rot !== null) break;
      const p = refOf(obj, 'Parent');
      obj = p ? objOf(p[0], p[1]) : null;
    }
    return shape(size || box(s), rot);
  },
  async firstPageSize(file: Blob): Promise<{ w: number; h: number } | null> {
    try {
      const head = latin1(new Uint8Array(await file.slice(0, PdfFacts.PAGE_HEAD_BYTES).arrayBuffer()));
      if (!/%PDF-/.test(head.slice(0, 1024))) return null;
      // 【追加 0.924】末尾も読む (/Root のある trailer や、追記された /Catalog・/Pages は末尾にあることが多い)
      const from = Math.max(PdfFacts.PAGE_HEAD_BYTES, file.size - PdfFacts.PAGE_TAIL_BYTES);
      const tail = file.size > from ? latin1(new Uint8Array(await file.slice(from).arrayBuffer())) : '';
      return PdfFacts.pageSizeOf(tail ? head + '\n' + tail : head);
    } catch (e) { ignored('読めないときは大きさが分からないとして扱う', e); return null; }
  },
  // 【追加 0.924】標準PDFの URL に付ける開き方。実際に使う合わせ方 (keep で引き継いだものも含む) が全体のときだけ、1 ページ目の大きさと
  // 枠 (frameW・frameH) を比べて決める。ほかは undefined (NativePdfBar.url が大きさ無しで決める)。0.923 までは ⚙ の設定が「全体」の
  // ときだけ大きさを測り、「前のファイルを引き継ぐ」で全体になったときと、PDFium の画面の「標準PDFビューワで開く」では測らずに、
  // 横長のページでも高さに合わせた (921-03)
  async nativeFit(file: Blob, frameW: number, frameH: number): Promise<string | undefined> {
    const m = InitialFit.pick('pdf').mode;
    if (m !== 'both' && m !== 'scale') return undefined;
    const page = InitialFit.isFirefox() ? null : await PdfFacts.firstPageSize(file);
    return InitialFit.nativeParam(page, frameW, frameH);
  },
  // ファイル情報に出す行 [見出し, 値]
  rows(f: PdfFacts): [string, string][] {
    // 見つからないときに添える断り (読んだ範囲・圧縮された部分)
    const notes = (zip: boolean) => {
      const n = [zip && f.compressed ? '圧縮された部分の中は調べていない' : '', f.whole ? '' : '先頭と末尾だけを調べた'].filter(Boolean);
      return n.length ? ' (' + n.join('。') + ')' : '';
    };
    const found = [
      ...f.external.map(x => '/' + x),
      ...(f.auto || []).map(x => x === 'OpenAction' ? '開いたときに動く指定 (/OpenAction)' : '操作のときに動く指定 (/AA)'),
      ...(f.embedded ? ['埋め込みファイル (/EmbeddedFile)'] : [])
    ];
    return [
      ['PDF の版', f.version ? f.version : '見出しから読めない'],
      ['PDF/A の申告', f.pdfa ? f.pdfa + ' を申告 (XMP の pdfaid。適合かどうかは調べていない)' : '見つからない' + notes(true)],
      ['暗号化', f.encrypted ? 'あり (/Encrypt)' : 'なし' + notes(false)],
      ['フォントの埋め込み', (f.fontFiles ? '埋め込みの印あり (/FontFile ' + f.fontFiles + ' 個、フォント ' + f.fonts + ' 個)'
        : f.fonts ? '埋め込みの印が見つからない (フォント ' + f.fonts + ' 個)' : '見つからない') + notes(true)],
      // 【変更 0.901】見出しを「外を参照する動作」から広げ、スクリプト・自動で動く指定・埋め込みファイルも並べる (S4)。
      // 0.900 までは JavaScript や自動実行のある PDF でも「見つからない」と出て、安全の目安に読む人には弱かった
      ['動作・スクリプト', found.length ? found.join('・') + ' が見つかった' + notes(false) : '見つからない (外を参照する動作・スクリプト・自動で動く指定・埋め込みファイル)' + notes(true)]
    ];
  }
};
