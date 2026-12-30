// 【追加 0.450】レイヤー化工事写真 (SVG) のレイヤの表示 / 非表示 (SvgLayers)。
// 0.449 までは 15-file-info.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
import { SVG_LAYERS_BYTES, SVG_LINKED_IMAGE_BYTES, SVG_LINKED_TOTAL_BYTES } from '../../../common/limits';   // 【変更 0.516】上限は台帳から
import { AppState, createTrackedObjectURL, revokePreviewUrl } from '../../base/app-state';
import { fileOf } from '../../base/file-rec';
import { isPreviewStale } from '../pdf/pdf-view';
import { currentViewKind } from '../../shell/layer-page-bars';
import type { FileRec } from '../../base/file-rec';
import { SvgParse, Svgz } from './svgz';
import { xmlHeadEncoding } from '../../../common/text/encoding';   // 【追加 0.1321】
import { xmlParserError } from '../../../common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { fileExt } from '../../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
// 【追加 0.343】型。レイヤー化工事写真 (SVG) のレイヤ 1 枚 (el: そのレイヤの要素、loose: 直下に散らばった図形のまとめ、
// orig*: 元の style・display・visibility (表示に戻すときに使う))
interface SvgLayer {
  el: Element[]; loose?: boolean; name?: string; kind?: string; visible?: boolean; count?: number; key?: string;
  origStyle?: (string | null)[]; origDisplay?: (string | null)[]; origVis?: (string | null)[];
}

// =================================================================================================
// 【追加 0.195】レイヤー化工事写真 (SVG) のレイヤの表示 / 非表示
//
// J-COMSIA・日建連の「工事写真レイヤ化」(デジタル写真管理情報基準 令和5年3月版で SVG 形式が
// 明記された) は、写真・電子小黒板・注釈を 1 つの SVG に重ねたもの。0.194 までは SVG を
// <img> にそのまま渡していたので、全部重ねた絵しか見られなかった。
//
// ● レイヤの見つけ方
//   【0.196】J-COMSIA の形は <g id="dcp_org_img"> (写真)・<g id="dcp_chalkboard_img"> (電子小黒板)・
//   <g id="dcp_annotation"> (注釈) が <svg> 直下に並ぶ (同会の SVG ビューワと見本 2 社で確認)。
//   この形はそのまま下の拾い方で 1 枚ずつのレイヤになる。それ以外の SVG も、作ったソフトに依らない形で拾う。
//   ルートの <svg> 直下の g・image・svg・use・a・switch を 1 枚のレイヤとする。直下が
//   包みの g 1 つだけなら、その中へ (3 段まで) 降りる。直下に散らばった図形 (path・text など)
//   は「その他の図形」として 1 枚にまとめる。2 枚以上見つかったときだけレイヤパネルを使える。
// ● 名前
//   inkscape:label → data-name → aria-label → 子の <title> → id → class の順に取り、
//   写真 / 電子小黒板 / 注釈 らしい語を含めば、その日本語名を前に付ける。上に重なる
//   (文書の後ろにある) ものから並べる。
// ● 表示の切り替え
//   読み込んだ SVG の DOM の display を書き換え、文字列に戻して Blob URL を作り直す。
//   <img> に渡すので、SVG の中のスクリプトや外部の読み込みは今までどおり動かない。
//   拡大率と位置は変えない。
// ● 外部の画像
//   <img> の SVG は隣のファイルを読めないので、<image> が相対パスで指している画像が
//   読み込んだフォルダの中にあれば、data: URL に埋め込んでから表示する。
// ● 状態はファイルごとに戻る (図面のレイヤと同じ)。
// =================================================================================================
export const SvgLayers = {
  MAX_BYTES: SVG_LAYERS_BYTES,
  doc: null as Document | null,
  layers: [] as SvgLayer[],     // { el: [要素], name, kind, visible, count, origStyle: [..] }
  seq: 0,
  img: null as HTMLImageElement | null,
  active() {   // SVG のレイヤの欄を使えるか (2 つ以上あるとき)
    return !!SvgLayers.doc && SvgLayers.layers.length >= 2 && currentViewKind() === 'image';
  },
  dispose() {   // SVG のレイヤを捨てる
    ++SvgLayers.seq;
    SvgLayers.doc = null;
    SvgLayers.layers = [];
    SvgLayers.img = null;
  },
  isSvgFile(fileData: FileRec) {   // SVG のファイルか
    const ext = fileExt(fileData.name);
    return ext === 'svg' || ext === 'svgz';   // 【変更 0.250】svgz (load は gzip を展開して読む)
  },
  // 写真・電子小黒板・注釈のどれらしいか (名前・id・class から)
  classify(s: string) {
    const t = String(s || '').toLowerCase();
    if (!t) return '';
    if (/kokuban|blackboard|black_board|chalk|board|黒板|こくばん/.test(t)) return '電子小黒板';
    if (/annot|anotation|chuu?shaku|注釈|note|marker|マーカ|comment|memo|drawing|draw|handwrit|手書|overlay|markup/.test(t)) return '注釈';
    if (/photo|picture|pict|shashin|写真|背景|background|\bbg\b|image|img/.test(t)) return '写真';
    return '';
  },
  _isHidden(el: Element) {   // 要素が初めから隠されているか
    if (el.getAttribute('display') === 'none' || el.getAttribute('visibility') === 'hidden') return true;
    const st = el.getAttribute('style') || '';
    return /(^|;)\s*display\s*:\s*none/i.test(st) || /(^|;)\s*visibility\s*:\s*hidden/i.test(st);
  },
  // SVG の図層 (Inkscape のレイヤ、id や title の付いたグループ) を探す
  findLayers(root: Element) {
    const SVG = 'http://www.w3.org/2000/svg';
    const SKIP = new Set(['defs', 'title', 'desc', 'metadata', 'style', 'script', 'symbol', 'clipPath', 'mask',
      'linearGradient', 'radialGradient', 'pattern', 'filter', 'marker', 'font', 'font-face', 'cursor', 'view']);
    const GROUP = new Set(['g', 'svg', 'image', 'use', 'a', 'switch']);
    const kids = (el: Element) => Array.from(el.children).filter((c: any) => c.namespaceURI === SVG && !SKIP.has(c.localName));   // 層として数える子の要素 (SVG の要素だけ)
    let list = kids(root);
    for (let d = 0; d < 3 && list.length === 1 && list[0].localName !== 'image' && list[0].localName !== 'use'; d++) {   // 【変更 0.1564】as any を外した
      const inner = kids(list[0]);
      if (inner.filter((c: any) => GROUP.has(c.localName)).length < 2 && inner.length < 2) break;
      list = inner;
    }
    const out: SvgLayer[] = [];
    const loose: Element[] = [];
    for (const el of list) {
      if (GROUP.has(el.localName)) out.push({ el: [el] });   // 【変更 0.1564】as any を外した
      else loose.push(el);
    }
    if (loose.length) out.push({ el: loose, loose: true });
    const INK = 'http://www.inkscape.org/namespaces/inkscape';
    out.forEach((L, i) => {
      const e = L.el[0];
      let label = '';
      if (!L.loose) {
        const title: any = Array.from(e.children).find((c: any) => c.localName === 'title');
        label = (e.getAttributeNS(INK, 'label') || e.getAttribute('data-name') || e.getAttribute('aria-label') ||
          (title ? title.textContent : '') || e.getAttribute('id') || e.getAttribute('class') || '').trim();
      }
      const hint = L.loose ? '' : [label, e.getAttribute('id'), e.getAttribute('class'), e.getAttribute('data-layer'),
        e.getAttribute('data-type')].filter(Boolean).join(' ');
      // J-COMSIA の決まった id (同会の SVG ビューワが見ている名前。見本 2 社とも同じ)
      const DCP: Record<string, string> = { dcp_org_img: '写真', dcp_chalkboard_img: '電子小黒板', dcp_annotation: '注釈' };
      const dcp = L.loose ? '' : (DCP[e.getAttribute('id')!] || '');
      if (dcp) label = '';
      let kind = dcp || SvgLayers.classify(hint);
      // 名前の無い画像 1 枚だけのレイヤ
      const imgs = L.el.reduce((n, x) => n + (x.localName === 'image' ? 1 : 0) + x.getElementsByTagNameNS(SVG, 'image').length, 0);
      const shapes = L.el.reduce((n, x) => n + 1 + x.getElementsByTagName('*').length, 0);
      L.count = shapes;
      L.kind = kind;
      if (L.loose) L.name = 'その他の図形';
      else if (kind && label && !label.includes(kind)) L.name = kind + ' (' + label.slice(0, 40) + ')';
      else if (kind && label) L.name = label.slice(0, 60);
      else if (kind) L.name = kind;
      else if (label) L.name = label.slice(0, 60);
      else L.name = (imgs > 0 && shapes - imgs <= 1 ? '画像 ' : 'レイヤ ') + (i + 1);
      L.visible = !L.el.every(x => SvgLayers._isHidden(x));
      L.origStyle = L.el.map(x => x.getAttribute('style'));
      L.origDisplay = L.el.map(x => x.getAttribute('display'));
      L.origVis = L.el.map(x => x.getAttribute('visibility'));
    });
    // 名前の無い一番下の画像は写真とみなす (写真の上に黒板・注釈を重ねる形のため)
    if (out.length >= 2 && !out[0].loose && !out[0].kind && /^画像 /.test(out[0].name || '')) { out[0].kind = '写真'; out[0].name = '写真'; }
    // 同じ名前が並ぶと区別できないので番号を付ける
    const seen = new Map();
    for (const L of out) seen.set(L.name, (seen.get(L.name) || 0) + 1);
    const no = new Map();
    for (const L of out) {
      if (seen.get(L.name) > 1) { const k = (no.get(L.name) || 0) + 1; no.set(L.name, k); L.name += ' ' + k; }
    }
    out.forEach((L, i) => { L.key = String(i); });
    // 上に重なるものから並べる
    return out.reverse();
  },
  /* 【追加 0.5181】成果品の中のファイルを指す <image> があるか (inlineExternal が書き換えうるか。data:・blob:・#・URL・絶対パスは除く) */
  linksOut(doc: Document) {
    const XL = 'http://www.w3.org/1999/xlink';
    for (const im of Array.from(doc.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'image'))) {
      const href = (im.getAttribute('href') || im.getAttributeNS(XL, 'href') || '').replaceAll('\\', '/');
      if (href && !/^(data:|blob:|#)/i.test(href) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(href) && href[0] !== '/' && !/^[a-z]:\//i.test(href)) return true;
    }
    return false;
  },
  // <image> が隣のファイルを指していたら data: URL に埋め込む
  // 【変更 0.200】参照先は SVG の場所から相対パスをたどって探す (コードレビュー_0199 の 3)。
  // 0.199 まではファイル名だけで探し、同じフォルダ、無ければ成果品のどこかの同じ名前の
  // ファイルを使っていた。電子納品の写真は P0000001.JPG のように名前が重なりやすく、
  // 別の写真を正しい画像のように出しうる。見つからないときは埋め込まない (画像は出ない)。
  // 大文字・小文字は区別しない (Windows で作られ、.JPG と .jpg が混ざるため)。
  async inlineExternal(doc: Document, fileData: FileRec, stale: () => boolean) {
    const XL = 'http://www.w3.org/1999/xlink';
    const imgs = Array.from(doc.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'image'));
    const base = String((fileData.file && fileData.file.customPath) || fileData.name || '').split('/');
    base.pop();
    let index: Map<string, FileRec> | null = null;   // 小文字にした完全なパス → ファイル (要るときに 1 回だけ作る)
    let n = 0;
    const urls = new Map<Blob, string | null>();   // 【追加 0.280】File → data: URL
    let total = 0;
    for (const im of imgs) {
      const href = im.getAttribute('href') || im.getAttributeNS(XL, 'href') || '';   // 【変更 0.1564】as any を外した
      if (!href || /^(data:|blob:|#)/i.test(href) || /^[a-z][a-z0-9+.-]*:\/\//i.test(href)) continue;
      let rel = href.split(/[?#]/)[0];
      try { rel = decodeURIComponent(rel); } catch {}
      rel = rel.replaceAll('\\', '/');
      if (!rel || rel[0] === '/' || /^[a-z]:\//i.test(rel)) continue;   // 絶対パスは成果品の中を指せない
      let parts: string[] | null = base.slice();
      for (const seg of rel.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') { if (parts.length > 1) parts.pop(); else { parts = null; break; } }
        else parts.push(seg);
      }
      if (!parts) continue;
      if (!index) {
        index = new Map();
        for (const f of AppState.files) {
          const cp = f?.file && f.file.customPath;
          if (cp && !index.has(cp.toLowerCase())) index.set(cp.toLowerCase(), f);
        }
      }
      const hit = index.get(parts.join('/').toLowerCase());
      if (!hit || fileOf(hit).size > SVG_LINKED_IMAGE_BYTES) continue;
      // 【追加 0.280】同じファイルの data: URL は 1 回だけ作って使い回し、読む合計は 256 MB までにする
      // (コードレビュー_0279 の C6)。0.279 は同じ画像を何度指しても毎回読み、合計の上限も無かった
      let url = urls.get(fileOf(hit));
      if (url === undefined) {
        if (total + fileOf(hit).size > SVG_LINKED_TOTAL_BYTES) continue;
        total += fileOf(hit).size;
        url = await new Promise<string | null>((res) => {
          const r = new FileReader();
          r.onload = () => res(r.result as string);
          r.onerror = () => res(null);
          r.readAsDataURL(fileOf(hit));
        });
        urls.set(fileOf(hit), url);
      }
      if (stale()) return n;
      if (!url) continue;
      // 【修正 0.769】参照のフラグメント (#view や #svgView(…)) は表示の範囲なので、data: URL の後ろに付け直す (データの使い回しは今までどおり)。
      // 0.766 までは落とし、参照先の SVG の別の範囲まで出した (0.740 のレビューの SVG 外部画像の表示領域)
      const hashAt = href.indexOf('#');
      const full = hashAt >= 0 && href.length > hashAt + 1 ? url + href.slice(hashAt) : url;
      im.setAttribute('href', full);   // 【変更 0.1564】as any を外した
      if (im.hasAttributeNS(XL, 'href')) im.setAttributeNS(XL, 'xlink:href', full);   // 【変更 0.1564】as any を外した
      n++;
    }
    return n;
  },
  // SVG を読んで図層を探し、出す・隠すの欄を作る (大きすぎるものは見ない)
  async load(fileData: FileRec, img: HTMLImageElement, token: number) {
    SvgLayers.dispose();
    const seq = SvgLayers.seq;
    const stale = () => isPreviewStale(token) || seq !== SvgLayers.seq;   // 表示がもう別のものに替わったか
    const file = fileData.file;
    if (!file || file.size > SvgLayers.MAX_BYTES) return false;
    let doc: Document | null = null;
    try {
      // 【変更 0.251】.svgz は閲覧で展開したもの (Svgz が覚えている) を読む。0.250 は圧縮したままの File を
      // 読み直してもう一度展開し、レイヤが無くても描き直していた (コードレビュー_0250 の R3)
      // 【変更 0.279】拡張子が .svg の gzip も同じく Svgz の展開を読む (上限 200 MB)。0.278 まではここで上限なしに
      // 展開し、<img> に出し直していた。今は閲覧 (PreviewStrategies.image) が展開したものを <img> に出している
      const z = Svgz.isName(fileData.name) || await Svgz.sniffGzip(file);
      let u8: Uint8Array | null = new Uint8Array(await (z ? await Svgz.toSvg(file) : file).arrayBuffer());
      if (stale()) return false;
      // 【変更 0.1321】BOM と宣言の読みを common/text-encoding (xmlHeadEncoding) に。0.1301 までは .NET の書いた encoding="utf-16" の
      // UTF-8 を UTF-16 で読んでレイヤを読めず、cp932 の宣言は UTF-8 で読んだ (18 回目のレビューの R1)
      const text = new TextDecoder(xmlHeadEncoding(u8) || 'utf-8').decode(u8);
      u8 = null;
      // 【追加 0.8331】長い値 (図形の d・埋め込んだ写真の base64 など) を空にした下見の文書 (SvgParse.skim) で、レイヤが 1 つ以下で外の画像も
      //   指していなければ、本当の解析をせずに終える。0.8330 までは、どの SVG も丸ごと DOMParser で解析し、線 2 万本の 7.9 MB の SVG で
      //   本体が 0.2〜0.27 秒止まった (下見は 0.045 秒と短くする手間 0.02 秒)。消すのは値の中身だけなので、要素の並び (レイヤの数)・
      //   外の画像を指す <image> の有無・XML として読めるかは同じ。レイヤが 2 つ以上か外の画像を指すなら、今までどおり本当の文字を解析する
      const sd = SvgParse.skim(file, text);
      if (stale()) return false;
      if (!sd.documentElement || sd.documentElement.localName !== 'svg' || xmlParserError(sd)) return false;
      if (SvgLayers.findLayers(sd.documentElement).length < 2 && !SvgLayers.linksOut(sd)) return false;
      doc = SvgParse.parse(file, text);   // 【変更 0.3421】信憑性確認と解析を分け合う (【変更 0.5181】読むだけの共有の文書)
    } catch (e) {
      console.debug('SVG の解析に失敗', e);
      return false;
    }
    if (stale() || !doc) return false;
    if (!doc.documentElement || doc.documentElement.localName !== 'svg' || xmlParserError(doc)) return false;
    // 【追加 0.5181】レイヤが 1 つ以下で外の画像も指していなければ、書き換えないので写さずに終える。書き換えるときだけ写す (SvgParse は共有)
    if (SvgLayers.findLayers(doc.documentElement).length < 2 && !SvgLayers.linksOut(doc)) return false;
    doc = doc.cloneNode(true) as Document;
    const root = doc.documentElement;
    const layers = SvgLayers.findLayers(root);
    let inlined = 0;
    try { inlined = await SvgLayers.inlineExternal(doc, fileData, stale); } catch (e) { console.debug(e); }
    if (stale()) return false;
    if (layers.length < 2 && !inlined) return false;
    SvgLayers.doc = doc;
    SvgLayers.layers = layers;
    SvgLayers.img = img;
    if (inlined) SvgLayers.render();
    return true;
  },
  // 図層を出す・隠すを SVG の要素に当てる (元の display・visibility は覚えておく)
  _apply(L: SvgLayer) {
    L.el.forEach((x, i) => {
      const strip = (s: string | null) => String(s || '').replace(/(^|;)\s*display\s*:\s*none\s*(!important)?\s*(?=;|$)/gi, '$1')   // style から display:none を取り除く
        .replace(/(^|;)\s*visibility\s*:\s*hidden\s*(!important)?\s*(?=;|$)/gi, '$1').replace(/^[;\s]+|[;\s]+$/g, '');
      const os = L.origStyle || [], od = L.origDisplay || [], ov = L.origVis || [];
      const base = strip(os[i]);
      if (L.visible) {
        if (base) x.setAttribute('style', base); else x.removeAttribute('style');
        const d = od[i], v = ov[i];
        if (d && d !== 'none') x.setAttribute('display', d); else x.removeAttribute('display');
        if (v && v !== 'hidden') x.setAttribute('visibility', v); else x.removeAttribute('visibility');
      } else {
        x.setAttribute('style', (base ? base + ';' : '') + 'display:none');
      }
    });
  },
  render() {   // レイヤの表示を当てて画像を作り直す
    if (!SvgLayers.doc || !SvgLayers.img) return;
    for (const L of SvgLayers.layers) SvgLayers._apply(L);
    const s = new XMLSerializer().serializeToString(SvgLayers.doc);
    const url = createTrackedObjectURL(new Blob([s], { type: 'image/svg+xml' }));
    const old = AppState.previewUrl;
    AppState.previewUrl = url;
    SvgLayers.img.src = url;
    if (old) revokePreviewUrl(old);
  },
  // ---- レイヤパネルの受け口 (図面と同じ形) ----
  infos() {
    return SvgLayers.layers.map(L => ({ key: L.key, name: L.name, visible: L.visible, count: null as number | null, hex: null as string | null, tip: null as string | null }));
  },
  setVisible(key: string, on: boolean) {   // レイヤを出す・隠す
    const L = SvgLayers.layers.find(x => x.key === key);
    if (!L) return;
    L.visible = !!on;
    SvgLayers.render();
  },
  setAll(on: boolean, onlyKey?: string) {   // すべてのレイヤを出す・隠す (onlyKey があればそれだけ出す)
    for (const L of SvgLayers.layers) L.visible = (onlyKey !== undefined) ? (L.key === onlyKey) : !!on;
    SvgLayers.render();
  },
  invert() {   // レイヤの表示を逆にする
    for (const L of SvgLayers.layers) L.visible = !L.visible;
    SvgLayers.render();
  }
};

