import { bundled, bundledBlobUrl, bundledDataUrl, bundledWasmUrl, importBundled } from '../../../common/wasm/bundled-code';   // 【追加 0.566】
import type { BundledSource, BundledUrl } from '../../../common/wasm/bundled-code';
import { OOXML_LIB_IMPORT_DEPTH, OOXML_LIB_SHEET_CELLS } from '../../../common/limits';   // 【変更 0.516】上限は台帳から
import { pageEl } from '../../base/prelude';
import { whenParsed } from '../../../common/dom-parsed';
import { bytesToBase64, unpackGzipBase64 } from '../../../common/wasm/base64';   // 【追加 0.1241】
import { applyBuiltinNumFmt, applyChartClip, applyChartLimits, applyChartTitle, applyDateFormat, applyEmfTextExtent, applyFontNameClass, applyLinkGuard, applyMathEngineUrl, applyPptScript, applyPptxEaFont, applyPptxNumMark, applyPptxSmallCaps, applyTimeFormat, applyXlsSmooth, applyXlsxHeaderFont, applyXlsxStrike, resolveOoxmlRefs } from '../../../common/lib-patches.mjs';   // 【追加 0.529】ライブラリの文字列の書き換えは台帳のモジュールだけが行う
import { registerMsFaces } from './ms-faces';
import { fileExt } from '../../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
// 【変更 0.409】0.408 までは 06-preview にあった。中身は変えていない
// =================================================================================================
// 【追加 0.178】外部ライブラリ @silurus/ooxml (xlsx・docx・pptx の表示) の読み込み役
//
// ライブラリは ES モジュール + wasm で配られていて、そのままでは file:// で開いた
// ページから import できない (モジュールの読み込みと wasm の取得が file:// を
// 受け付けない)。そこで、同じフォルダの qolede-ooxml/ に「モジュールの本文を
// 文字列として持つ普通の JS」(qd-ooxml-*.js) を置き、ここで Blob URL にしてから
// import する。モジュール同士の参照先は変換のときに「@@QD:名前@@」という印に
// してあるので、Blob URL を作るときに差し替える (依存先から順に作る)。
//   ・qd-ooxml-common.js は 3 形式で共通の部品、-docx / -xlsx / -pptx は形式ごと。
//     開いた形式の分だけ読む (Word を開かなければ Word の部品は読まない)。
//   ・同梱していない部品 (描画を Worker で行う方式の部品) は、読み込もうとしたら
//     例外を出す小さな代わりのモジュールにする (既定の使い方では読まれない)。
// =================================================================================================
// 【追加 0.1106】渡す部品の名前とモジュールの中の名前
export const OOXML_EXTRAS: ReadonlyArray<readonly [string, string]> = [
  ['math', 'math.mjs'], ['chartEx', 'chart-ex.mjs'], ['threeD', 'three-d.mjs'], ['regionMap', 'region-map.mjs'], ['tiff', 'tiff.mjs'],
];
export const OoxmlLib = {
  DIR: 'qolede-ooxml-0.92.2.claudecode/',    // 【注記 0.515】埋め込みが無いときだけ見る置き場の名前。配る HTML は埋め込み (今の版) を使うので、ここは読まない
                                             // 【変更 0.762】同梱の版 (lib-patches.mjs の OOXML.version) に合わせて 0.88.0 から 0.89.11 にした (レビュー指摘 F2)。【変更 0.828】0.90.0 にした。【変更 0.949】0.91.0 にした。【変更 0.976】0.91.2 にした
  scripts: new Map<string, Promise<void>>(),
  urls: new Map<string, BundledUrl>(),
  files() { return (self as any).QdOoxmlFiles || {}; },
  // 【追加 0.904】ライブラリの「大きさの上限を超えた」の例外か (0.877 のレビューの P5)。1 枚のシートのセルが 25 万個を超える xlsx などで出る
  isLimit(e: unknown) {
    const x = e as { name?: unknown; message?: unknown } | null;
    return !!x && (x.name === 'OoxmlResourceLimitError' || /resource limit exceeded/i.test(String(x.message || '')));
  },
  /*
   * 【追加 0.5181】ライブラリに渡す前に、上限を超えると分かっている xlsx か (最初に出すシートの値のあるセルの数、OfficeCore.sniff の
   * firstSheetValues)。超えるなら、ライブラリが断ったときと同じ形の例外を返す (isLimit が真)。開くときと縮小画像で使う
   */
  limitBefore(sn: { kind?: string | null; firstSheetValues?: number } | null | undefined): Error | null {
    if (!sn || sn.kind !== 'xlsx' || !((sn.firstSheetValues || 0) > OOXML_LIB_SHEET_CELLS)) return null;
    const x = new Error('resource limit exceeded (値のあるセル ' + sn.firstSheetValues + ' 個)');
    x.name = 'OoxmlResourceLimitError';
    return x;
  },
  // 【追加 0.184】HTML に埋め込んだライブラリ (id="qd-ooxml-pack") を展開して QdOoxmlFiles にする。
  // 中身: [見出しの長さ 4 バイト][見出し JSON {名前: {t, o, n}}][部品の本文をつなげたもの] を Brotli → base64 (【変更 0.9712】0.9711 までは gzip。頭で見分けて広げる)。
  packed: null as Promise<void> | null,
  // 埋め込んだ ooxml の部品 (Brotli → base64) を一度だけ解いて、部品ごとの本文を取り出す
  unpack() {
    if (!OoxmlLib.packed) {
      OoxmlLib.packed = (async () => {
        await whenParsed();   // 【追加 0.380】埋め込みを読み終えるまで待つ
        const el = pageEl('qd-ooxml-pack');
        const b64 = el.textContent.replace(/\s+/g, '');
        if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザでは同梱のライブラリを展開できません (DecompressionStream がありません)。');
        const u8 = await unpackGzipBase64(b64);   // 【変更 0.1562】common/base64 の 1 つを使う   // 【変更 0.1241】ブラウザ内蔵の解き方があれば使う
        const hl = u8[0] | (u8[1] << 8) | (u8[2] << 16) | (u8[3] << 24);
        const head = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + hl)));
        const base = 4 + hl;
        const dec = new TextDecoder();
        const toB64 = bytesToBase64;   // 【変更 0.1241】ブラウザ内蔵の Uint8Array.prototype.toBase64 があれば使う
        const files: Record<string, { t: string; s: string }> = {};
        for (const [name, e] of Object.entries(head)) {
          const part = u8.subarray(base + (e as any).o, base + (e as any).o + (e as any).n);
          files[name] = { t: (e as any).t, s: (e as any).t === 'wasm' ? toB64(part) : dec.decode(part) };
        }
        (self as any).QdOoxmlFiles = Object.assign((self as any).QdOoxmlFiles || {}, files);
        // 【変更 0.185】埋め込みの文字列 (約 5.6 MB) を捨てるのは、展開がうまくいってから。
        // 0.184 は展開の前に捨てていたので、途中で失敗すると 2 度目からは
        // 「フォルダが見つかりません」になり、やり直せなかった。
        el.textContent = '';
      })();
      OoxmlLib.packed.catch(() => { OoxmlLib.packed = null; });
    }
    return OoxmlLib.packed;
  },
  // 部品のスクリプトを読み込む (埋め込みがあれば解いた中から)
  loadScript(part: string): Promise<unknown> {
    // 【追加 0.380】HTML を読んでいる途中なら、埋め込みがあるかどうかを読み終えてから決める
    if (document.readyState === 'loading') return whenParsed().then(() => OoxmlLib.loadScript(part));
    const packEl = document.getElementById('qd-ooxml-pack');
    if (packEl && (packEl.textContent.length > 0 || OoxmlLib.packed)) return OoxmlLib.unpack();
    let loading = OoxmlLib.scripts.get(part);
    if (!loading) {
      OoxmlLib.scripts.set(part, loading = new Promise((resolve: any, reject) => {
        const s = document.createElement('script');
        s.src = OoxmlLib.DIR + 'qd-ooxml-' + part + '.js';
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => {
          OoxmlLib.scripts.delete(part);
          reject(new Error('ライブラリのファイル (' + OoxmlLib.DIR + 'qd-ooxml-' + part + '.js) が見つかりません。'));
        };
        document.head.appendChild(s);
      }));
    }
    return loading;
  },
  // 部品の名前から、読み込む URL (中の import も替えた Blob の URL) を作る
  url(name: string, depth = 0): BundledUrl {
    const hit = OoxmlLib.urls.get(name);
    if (hit) return hit;
    const f = OoxmlLib.files()[name];
    let code: BundledSource;
    if (!f) {
      code = bundled('throw new Error(' + JSON.stringify('Qolédé に同梱していない部品です: ' + name) + ');');
    } else if (f.t === 'wasm') {
      // wasm は data: URL で渡す。ライブラリの解析用 Worker は data: URL なら
      // 取得 (fetch) せずにその場で読み込む。file:// のページから作った Worker は
      // Blob URL も file:// も取得できないため、この形にする。
      const u = bundledWasmUrl(bundled(f.s));
      OoxmlLib.urls.set(name, u);
      f.s = '';
      return u;
    } else if (/^(legacy-[a-z]+-source-module|od[tps]-source-module|[a-z]+-source-worker).mjs$/.test(name)) {
      // 【追加 0.1115】OpenDocument の読みの本体 (odt・ods・odp-source-module) も同じ形 (他の部品を読まない 1 本。Worker から読む)
      // 【追加 0.485】旧形式の読みの本体 (legacy-*-source-module) と、それを開く Worker が読み込む本体側の窓口 (*-source-worker)。どちらも他の部品を読まない自己完結の 1 本で、data: URL で渡す。file:// のページから起こした
      // Worker (data: URL) は Blob URL を読めない (tools/ooxml-pack.mjs の説明を参照)
      const u = bundledDataUrl(bundled(applyXlsSmooth(applyPptScript(f.s, name), name)));   // 【追加 0.13281】.ppt の上付き・下付き。【追加 0.13701】.xls の直線の散布図
      OoxmlLib.urls.set(name, u);
      f.s = '';
      return u;
    } else {
      if (depth > OOXML_LIB_IMPORT_DEPTH) throw new Error('ライブラリの部品の参照が深すぎます: ' + name);
      // 【追加 0.391】import() で読む部品は、その import() が動いたときに Blob URL を作る。0.89 から
      // 「A が B を import() し、B が A を import する」輪があり、先に作ろうとすると終わらない (参照が深すぎる)。
      (self as any).QdOoxmlUrl ??= (n: string) => OoxmlLib.url(n);
      let src = resolveOoxmlRefs(f.s, (n: string) => OoxmlLib.url(n, depth + 1));
      // 【変更 0.391】0.89 からリンクの判定は hyperlink-* ではなく別の部品 (bounded-raw-part-cache-*) に入ったので、名前ではなく中身で探す
      src = OoxmlLib.guardLinks(src, name);
      src = applyMathEngineUrl(src, name);   // 【追加 0.1106】数式の部品が描き手 (mathjax-stix2.js) を同梱のものから読むように
      src = applyBuiltinNumFmt(src, name);   // 【追加 0.13091】分数と日本語の日付・時刻の内蔵の番号
      src = applyTimeFormat(src, name);   // 【追加 0.13191】時刻の「分」と秒の丸め
      src = applyDateFormat(src, name);   // 【追加 0.13231】1900/1/0 と英語の月名
      src = applyEmfTextExtent(src, name);   // 【追加】SETMAPMODE の無い EMF の図が空白になる
      src = applyPptxNumMark(src, name);   // 【追加 0.14641】ODP の ①・ア などの番号
      src = applyPptxEaFont(src, name);   // 【追加 0.14361】書体の指定が無い日本語の字は MS ゴシック・MS 明朝
      src = applyPptxSmallCaps(src, name);   // 【追加 0.18401】cap="small" を小型英大文字にする
      src = applyXlsxHeaderFont(src, name);   // 【追加】行番号・列の記号が斜体になることがある
      src = applyFontNameClass(src, name);   // 【追加】無い明朝系の書体がゴシック系になる
      src = applyXlsxStrike(src, name);   // 【追加 0.14241】下揃えのセルの取り消し線の高さ
      src = applyChartClip(src, name);   // 【追加 0.13631】グラフの線と印をプロットの枠で切る
      src = applyChartTitle(src, name);   // 【追加 0.13791】軸の題を軸の側に置く
      src = applyChartLimits(src, name);   // 【追加】グラフの札の改行と表示形式の長さの上限
      code = bundled(src);
    }
    const u = bundledBlobUrl(code);
    OoxmlLib.urls.set(name, u);
    if (f) f.s = '';          // 本文の文字列はもう要らない (メモリを返す)
    return u;
  },
  // 【追加 0.185】文書の中のリンク (Word・Excel・PowerPoint) で開いてよい先を絞る。
  // ライブラリは http・https・mailto・tel のほかに「スキームの無い値」も通して
  // window.open する。この HTML は file:// で開くので、"\\server\share" や
  // "//server/share" のような値は file://server/share になり、Windows では
  // ネットワーク上の共有 (UNC) へ繋ぎに行く (そのとき Windows のログオン情報の
  // 一部が相手に送られうる)。内蔵の読み取り (OfficeCore の safeUrl) と同じく、
  // スキームの無い値は開かないようにする。文書の中の「しおり」への移動は
  // 別の経路なので影響しない。
  // 置き換える箇所が無い部品は何もしない。【変更 0.529】置き換えは台帳 (common/lib-patches.mjs) が行い、対象の部品に 1 か所ないときは例外にする。
  // 埋め込みは tools/ooxml-pack.mjs と tests/unit/lib-patches.test.ts が先に確かめる。
  guardLinks(src: string, name?: string) { return applyLinkGuard(src, name); },
  // 【追加 0.485】古い形式 (doc・xls・ppt) を読む部品 (@silurus/ooxml-legacy-office)。ext: 'doc' | 'xls' | 'ppt'。
  // 返すのは { legacyDoc } などの、表示のオプションにそのまま渡せるもの。使うときに読む (読んでも何も取りに行かない)
  async legacy(ext: string): Promise<Record<string, unknown>> {
    await OoxmlLib.loadScript('common');
    const m = await importBundled(OoxmlLib.url(ext + '.mjs'));
    const key = 'legacy' + ext[0].toUpperCase() + ext.slice(1);
    return { [key]: m[key] };
  },
  // 【追加 0.1115】OpenDocument (odt・ods・odp) を読む部品 (@silurus/ooxml-opendocument、MIT)。ext: 'odt' | 'ods' | 'odp'。
  // 返すのは { odt } などの、表示のオプションにそのまま渡せるもの (odt は Word、ods は Excel、odp は PowerPoint の表示に渡す)。
  // 読むだけでは何も取りに行かない (読みの本体と wasm は文書を開いたときに読む)
  async odf(ext: string): Promise<Record<string, unknown>> {
    if (!/^od[tps]$/.test(ext)) throw new Error('OpenDocument の種類が違います: ' + ext);
    await OoxmlLib.loadScript('common');
    const m = await importBundled(OoxmlLib.url(ext + '.mjs'));
    return { [ext]: m[ext] };
  },
  // 表示用ライブラリで描く OpenDocument の種類と、渡す先の表示 (odm・odg などはライブラリが読まないので内蔵の読み取りのまま)
  odfLibKind(odf: string | null | undefined): string | null {
    return odf ? ({ odt: 'docx', ods: 'xlsx', odp: 'pptx' } as Record<string, string>)[odf] || null : null;
  },
  // 古い形式の種類 (中身が OLE の複合文書で、名前の末尾が doc・xls・ppt の仲間)。違っていても、ライブラリが断るだけ
  legacyKind(name: string, buf: ArrayBuffer): 'doc' | 'xls' | 'ppt' | null {
    const h = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    if (!(h[0] === 0xD0 && h[1] === 0xCF && h[2] === 0x11 && h[3] === 0xE0)) return null;
    const e = fileExt(name);
    return /^(doc|dot)$/.test(e) ? 'doc' : /^(xls|xlt)$/.test(e) ? 'xls' : /^(ppt|pps|pot)$/.test(e) ? 'ppt' : null;
  },
  // 【追加 0.1106】ライブラリが「使う側が渡したときだけ使う」部品 (同梱はしていたが 0.1105 まで渡していなかった)。
  //   math: Word・PowerPoint の数式 (OMML) を MathJax (STIX2 の字形を内蔵) で描く。描き手 (約 4 MB) は数式のある文書を開いたときに読む。
  //   chartEx: Excel 2016 からのグラフ (じょうご・パレート・箱ひげ・サンバースト・ツリーマップ・ヒストグラム・ウォーターフォール)。
  //   threeD: 3-D のグラフ。regionMap: 地図のグラフ (Natural Earth の境界)。tiff: 文書に貼った TIFF の画像。
  // どれも読むだけでは何も取りに行かない。1 つが読めなくても、ほかの部品と文書の表示は続ける (その部分だけ今までどおり描かない)
  extrasP: null as Promise<Record<string, unknown>> | null,
  // 数式・ChartEx などの追加の部品をまとめて読み込む (読めないものは飛ばす)
  extras(): Promise<Record<string, unknown>> {
    if (!OoxmlLib.extrasP) {
      OoxmlLib.extrasP = (async () => {
        await OoxmlLib.loadScript('common');
        const out: Record<string, unknown> = {};
        for (const [key, part] of OOXML_EXTRAS) {
          try {
            const m = await importBundled(OoxmlLib.url(part));
            if (m && m[key]) out[key] = m[key];
          } catch (e) { console.warn('ooxml: 部品 ' + part + ' を読めません', e); }
        }
        return out;
      })();
      OoxmlLib.extrasP.catch(() => { OoxmlLib.extrasP = null; });
    }
    return OoxmlLib.extrasP;
  },
  // 【追加 0.1106】表示・印刷・縮小画像で同じに渡すオプション。regionalFormat は数値・日付の書式の「地域の既定」(既定の auto はブラウザの言語で、
  // 英語のブラウザだと和暦・円の既定の書式が米国式になる)。0.91 で無くなった useGoogleFonts は渡さない (渡すと注意が出るだけ)
  async baseOptions(): Promise<Record<string, unknown>> {
    return Object.assign({ cjkFallback: 'jp', regionalFormat: 'ja-JP' }, await OoxmlLib.extras());
  },
  // kind: 'docx' | 'xlsx' | 'pptx' → そのモジュールの公開物 (DocxScrollViewer など)
  async module(kind: string): Promise<any> {   // @silurus/ooxml のモジュール (型の宣言が無い)
    await Promise.all([OoxmlLib.loadScript('common'), OoxmlLib.loadScript(kind), registerMsFaces()]);   // 【変更 0.14361】MS 系の日本語の書体の太字 (ms-faces.ts)
    return await importBundled(OoxmlLib.url(kind + '.mjs'));
  }
};
