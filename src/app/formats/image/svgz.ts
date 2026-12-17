import { FormatError, UserError, errProp } from '../../../common/errors';   // 【追加 0.846】
import { SVGZ_EXPANDED_BYTES, SVG_SKIM_VALUE_CHARS } from '../../../common/limits';   // 【変更 0.516】上限は台帳から
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】
// 【追加 0.450】SVGZ (gzip で圧縮した SVG) を展開する (Svgz)。
// 0.449 までは 15-file-info.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
// =================================================================================================
// 【追加 0.250】SVGZ (SVG を gzip で圧縮したもの)
//
// サーバーから届くときは Content-Encoding で展開されるが、ここでは手元のファイルを Blob URL で
// <img> に渡すので、ブラウザは展開してくれない。DecompressionStream('gzip') で展開した SVG を
// File にして返し、閲覧・縮小画像・信憑性確認はそれを SVG として使う。同じファイルは 1 度だけ
// 展開する (WeakMap に約束を持つ)。中身が gzip でなく素の SVG なら、そのまま SVG として返す。
// 読めないときは、利用者に見せる理由を message に入れた Error を投げる。
// =================================================================================================
export const Svgz = {
  MAX_BYTES: SVGZ_EXPANDED_BYTES,   // 展開後の上限
  // 【変更 0.251】覚えるのは新しい順に CACHE_MAX 件だけ (File → 約束)。0.250 は WeakMap で、鍵の File を
  // データセットが持ち続けるため、展開した中身が全部残っていた (コードレビュー_0250 の R2)。
  // 一覧の縮小画像・関連の帯・信憑性確認は覚えずに展開する (toSvg の第 2 引数を false にする)。
  cache: new Map<Blob, Promise<File>>(),
  CACHE_MAX: 3,
  isName(name: string | null | undefined) {
    return /\.svgz$/i.test(String(name || ''));
  },
  // 【追加 0.901】<img> に渡す SVG の Blob に、種類 (image/svg+xml) を付ける (0.877 のレビューの S2)。
  // ブラウザは、種類が空の Blob を <img> に渡されると、ラスター画像は中身から見分けるが SVG は見分けない。ZIP から開いた成果品の
  // File には種類が無く (common/zip-delivery)、0.900 までは .svg のプレビュー・縮小画像・関連の帯が壊れた画像の印になった
  // (フォルダから開いた File は OS が拡張子から種類を付けるので出る)。.svg 以外と、種類が付いているものはそのまま返す。
  // <img> に出すかぎり、種類を付けても SVG の中のスクリプトは動かず、外へも読みに行かない
  typed<T extends Blob>(file: T, name: string | null | undefined): T | Blob {
    return /\.svg$/i.test(String(name || '')) && file.type !== 'image/svg+xml' ? file.slice(0, file.size, 'image/svg+xml') : file;
  },
  isGzip(u8: Uint8Array | null | undefined) {
    return !!u8 && u8.length >= 2 && u8[0] === 0x1F && u8[1] === 0x8B;
  },
  // 【追加 0.279】ファイルの先頭が gzip の印か (拡張子が .svg の gzip を見分ける。コードレビュー_0277 の R3)
  async sniffGzip(file: Blob) {
    try { return Svgz.isGzip(new Uint8Array(await file.slice(0, 2).arrayBuffer())); } catch { return false; }
  },
  // 先頭が SVG の文書らしいか (UTF-16 の BOM も見る)
  // 【変更 0.251】先頭 64 KB まで見る。0.250 は 4 KB で、長い注記や DOCTYPE の後に <svg が来る SVG を断っていた (R10)
  HEAD_BYTES: 65536,
  looksSvg(u8: Uint8Array) {
    const head = u8.subarray(0, Svgz.HEAD_BYTES);
    let enc = 'utf-8';
    if (head.length >= 2 && head[0] === 0xFF && head[1] === 0xFE) enc = 'utf-16le';
    else if (head.length >= 2 && head[0] === 0xFE && head[1] === 0xFF) enc = 'utf-16be';
    // 【変更 0.769】根の要素の接頭辞が svg 以外 (<p:svg xmlns:p="http://www.w3.org/2000/svg">) でも、SVG の名前空間の svg なら SVG とする。
    // 0.766 までは <svg の文字だけを見て、別の接頭辞の SVG を断った (0.701 のレビューの SVGZ 名前空間接頭辞)
    const t = new TextDecoder(enc).decode(head);
    if (/<svg[\s>:]/i.test(t)) return true;
    const m = /<([A-Za-z_][\w.-]*):svg[\s>/]/.exec(t);
    // 【修正 0.857】逆斜線を重ねる。0.769 の式は普通の文字列の中に \s・\. を書いたので s・. になり、「=」の前後に空白や改行のある宣言
    // (xmlns:p = "…") を SVG と認めなかった (0.802 のレビューの A4)
    return !!m && new RegExp('xmlns:' + m[1].replace(/[.]/g, '\\.') + '\\s*=\\s*["\']http://www\\.w3\\.org/2000/svg["\']').test(t);
  },
  // SVGZ (gzip の SVG) を展開した SVG のファイルを返す。結果は少しの数だけ覚えておく
  toSvg(file: File, remember = true): Promise<File> {
    let p = Svgz.cache.get(file);
    if (p) {
      Svgz.cache.delete(file);   // 新しい側へ並べ直す
      Svgz.cache.set(file, p);
      return p;
    }
    p = Svgz._toSvg(file);
    if (remember) {
      Svgz.cache.set(file, p);
      for (const k of Svgz.cache.keys()) { if (Svgz.cache.size <= Svgz.CACHE_MAX) break; Svgz.cache.delete(k); }
      // 【変更 0.257】失敗も覚える (0251 の N1)。0.256 は失敗を外していたので、閲覧・属性・信憑性確認がそれぞれ
      // 展開し直した。覚えるのは 3 件までなので増えない
      p.catch(() => {});
    }
    return p;
  },
  // 【追加 0.251】一覧の縮小画像は 1 件ずつ展開する (見えている分を一度に展開しない。R5)
  thumbTail: Promise.resolve() as Promise<unknown>,
  // 【変更 0.257】stale: 順番が来たときにもう要らなければ展開せずに AbortError で断る (0251 の N2)
  thumb(file: File, stale?: () => boolean): Promise<File> {
    const p = Svgz.thumbTail.then(() => (stale && stale()) ? Promise.reject(new DOMException('', 'AbortError')) : Svgz.toSvg(file, false));
    Svgz.thumbTail = p.then(() => {}, () => {});
    return p;
  },
  // gzip なら展開して SVG のファイルにする (gzip でなく中身が SVG ならそのまま)
  async _toSvg(file: File): Promise<File> {
    const name = String(file.name || 'image.svgz').replace(/z$/i, '') || 'image.svg';
    const opt = { type: 'image/svg+xml', lastModified: file.lastModified || Date.now() };
    const head = new Uint8Array(await file.slice(0, Svgz.HEAD_BYTES).arrayBuffer());
    if (!Svgz.isGzip(head)) {
      if (Svgz.looksSvg(head)) return new File([file], name, opt);
      throw new FormatError('gzip で圧縮した SVG ではありません (gzip の印 1F 8B で始まらず、SVG の文書でもありません)。');
    }
    if (typeof DecompressionStream !== 'function') throw new UserError('このブラウザは gzip の展開に対応していないため、SVGZ を開けません。');
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > Svgz.MAX_BYTES) {
          reader.cancel().catch(() => {});
          throw Object.assign(new UserError('展開すると ' + mbText(Svgz.MAX_BYTES) + ' を超えるため開きません。'), { svgzReason: true });
        }
        chunks.push(value);
      }
    } catch (e) {
      if (errProp(e, 'svgzReason')) throw e;
      throw new FormatError('gzip の展開に失敗しました。ファイルが壊れているか、途中で切れています。', { cause: e });
    }
    const blob = new Blob(chunks as Uint8Array<ArrayBuffer>[], opt);
    if (!Svgz.looksSvg(new Uint8Array(await blob.slice(0, Svgz.HEAD_BYTES).arrayBuffer()))) {
      throw new FormatError('gzip は展開できましたが、中身が SVG ではありません。');
    }
    return new File([blob], name, opt);
  }
};

// 【追加 0.3421】SVG の解析を、レイヤの欄 (SvgLayers.load) と写真の信憑性確認 (PhotoAuth.checkSvg) で分け合う (49 回目のレビュー、速さ)。
//   2 つは同じファイルを開いたときにそれぞれ DOMParser で解析し、PC の実物のレイヤー化写真で 2 回の解析が 12〜30 ms、8 MB の SVG で 2 回 400 ms だった。
//   直前に解析したファイルと文字 (読んだ文字コードも含めて同じ文字) が同じなら、解析した文書の写し (cloneNode) を返す。写しは 1 ms 未満〜9 ms。
//   レイヤの欄は受け取った文書を書き換える (表示・外の画像の埋め込み) ので、控えには書き換える前の写しを置き、渡すのはいつも別の写しか解析したもの。
//   控えは最後の 1 つだけ (成果品を開き直すときに放す)。
// 【変更 0.5181】渡す文書は読むだけの共有の 1 つにした (控えに写しを作らない)。書き換える側 (レイヤの欄) が、書き換えると決めたときに自分で写す。
//   0.5161 までは解析のたびに控えの写しを作り、2 つ目の読み手にも写しを渡していた (10 万本の線の 4 MB の SVG で写しが 2 回 0.2 秒ずつ)。
//   信憑性確認 (PhotoAuth.checkSvg) は読むだけ。レイヤの欄はレイヤが 2 つ以上か外の画像を埋め込むときだけ写して書き換える
export const SvgParse = {
  last: null as { file: Blob; text: string; doc: Document } | null,
  /** 読むだけの文書を返す (書き換えない。書き換えるときは cloneNode で写してから) */
  parse(file: Blob | null, text: string): Document {
    const l = SvgParse.last;
    if (file && l && l.file === file && l.text === text) return l.doc;
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (file) SvgParse.last = { file, text, doc };
    return doc;
  },
  /** 【追加 0.8021】下見の文書: 長い値を空にした文字 (skimText) を解析したもの。要素の並び・名前空間・短い属性 (id など)・XML として読めるかは
   *  本当の文書と同じ (長い値の中身だけが違う)。短くするものが無ければ本当の文書。レイヤの欄と信憑性確認は、まずこれで足りるかを見る */
  lastSkim: null as { file: Blob; text: string; doc: Document } | null,
  skim(file: Blob | null, text: string): Document {
    const l = SvgParse.last, k = SvgParse.lastSkim;
    if (file && l && l.file === file && l.text === text) return l.doc;
    if (file && k && k.file === file && k.text === text) return k.doc;
    const s = SvgParse.skimText(text);
    if (s === null) return SvgParse.parse(file, text);
    const doc = new DOMParser().parseFromString(s, 'image/svg+xml');
    if (file) SvgParse.lastSkim = { file, text, doc };
    return doc;
  },
  /** 【追加 0.8021】下見の文書の文字: 長い (SVG_SKIM_VALUE_CHARS 字以上の) 引用の中身を空にする。短くするものが無ければ null。
   *  ・中身に < > & " ' と XML で使えない字 (制御文字・U+FFFE・U+FFFF・サロゲート) のどれかがあるものは触らない。属性の値・文字・注釈の中に
   *    留まり、要素の境・実体の参照をまたがず、XML として読めるかも変わらない (引用符は残すので、消した前後の字がつながらない)。
   *  ・名前空間の宣言 (xmlns…) は残す (要素の名前空間が変わるため)。href は data: なら「data:,」に、ほかは残す (外の画像の見分けのため) */
  skimText(text: string): string | null {
    let n = 0;
    const re = new RegExp('([\\w:.-]+)(\\s*=\\s*)(["\'])([^"\'<>&\\0-\\x08\\x0b\\x0c\\x0e-\\x1f\\ud800-\\udfff\\ufffe\\uffff]{' + SVG_SKIM_VALUE_CHARS + ',})\\3', 'g');
    const out = text.replace(re, (m, name: string, eq: string, q: string, v: string) => {
      if (name.startsWith('xmlns')) return m;
      if (/href$/i.test(name)) { if (!/^\s*data:/i.test(v)) return m; n++; return name + eq + q + 'data:,' + q; }
      n++;
      return name + eq + q + q;
    });
    return n ? out : null;
  },
  clear() { SvgParse.last = null; SvgParse.lastSkim = null; },
};
