// =================================================================================================
// 【追加 0.3381】1 つの XML の OpenDocument (.fodt・.fods・.fodp・.fodg・.fodm) を、ZIP の OpenDocument (パッケージ) に組み直す
//
// 表示用ライブラリ (@silurus/ooxml-opendocument) は ZIP の中の mimetype を見て odt・ods・odp を引き受ける。1 つの XML の形は
// ZIP でないので、0.3380 までは内蔵の読み取り (簡易表示) でしか開けず、ヘッダー・フッター、注釈、章番号、条件付き書式などが出なかった。
// 0.1136 (Office の XML 文書) と同じ考えで、部品を取り出して ZIP に入れ直す。LibreOffice が 1 つの XML を読むときと同じ分け方:
//   content.xml  = 書体の宣言・自動のスタイル・本文 (office:document-content)
//   styles.xml   = 書体の宣言・スタイル・自動のスタイル・マスターページ (office:document-styles)
//   meta.xml・settings.xml、META-INF/manifest.xml、先頭に圧縮しない mimetype
// 中に base64 で入った画像 (office:binary-data) は Pictures/ のファイルにし、埋め込みのグラフ・数式 (draw:object の中の office:document) は
// 「Object N/」の部品にする。部品の XML は元の文字を切り出して使う (読み直して書き出すと名前空間の宣言などが変わるため)。
// 組み直せないもの (途中で切れた XML など) は null を返し、呼ぶ側は今までどおり内蔵の読み取りで開く。
// =================================================================================================
import { base64ToBytes } from '../../common/wasm/base64';
import { decodeXmlBytes } from '../../common/text/encoding';
import { storedZip } from '../ooxml/flat-opc';
import { looksFlatOdf, odfKindOfMime } from './ods';
import { ZipReader } from '../../common/archive/zip';
import { openZip } from '../common/prelude';

// 【追加 0.3382】表示用ライブラリが引き受けない種類を、引き受ける種類の形に見せる。
//   odg (図形描画) → odp: 本文の office:drawing を office:presentation に替えるだけで、ページ (draw:page)・図形・マスターページは同じ書き方
//   odm (マスター文書) → odt: 本文は同じ office:text (中の文書へのリンクの節は、LibreOffice が保存した写しを持つ)
// 替えるのは mimetype と根の直下の本文の要素の名前だけ。描けなければ呼ぶ側が元のまま内蔵の読み取りで開く
const STAND_IN: Record<string, { kind: string; mime: string }> = {
  odg: { kind: 'odp', mime: 'application/vnd.oasis.opendocument.presentation' },
  odm: { kind: 'odt', mime: 'application/vnd.oasis.opendocument.text' }
};
/* 表示用ライブラリに代わりの種類で渡せる OpenDocument の種類か (odg・odm) */
export function odfStandInKind(kind: string | null | undefined): string | null { return kind && STAND_IN[kind] ? STAND_IN[kind].kind : null; }
/* content.xml (または 1 つの XML の全体) の本文の要素の名前を替える。pre は office の名前空間の接頭辞 (「office:」など) */
function standInBody(text: string, from: string, pre: string): string {
  if (from !== 'odg') return text;
  const p = pre.replace(/[.]/g, '\\.');
  return text.replace(new RegExp('<(/?)' + p + 'drawing(?=[\\s/>])', 'g'), '<$1' + pre + 'presentation');
}

export interface OdfStandIn { kind: string; from: string; zip: Uint8Array; }   // 別の種類の形に組み直した ODF
/* 【追加 0.3382】ZIP の odg・odm を、odp・odt の形の ZIP (圧縮しない) に組み直す。違う種類・読めないときは null */
export async function odfStandInZip(buf: ArrayBuffer, from: string): Promise<OdfStandIn | null> {
  const to = STAND_IN[from];
  if (!to) return null;
  try {
    const z = await openZip(buf);
    const enc = new TextEncoder();
    const content = await z.text('content.xml');
    if (!content) return null;
    const root = rootTagOf(content, 'document-content');
    if (!root) return null;
    const files: { name: string; data: Uint8Array }[] = [{ name: 'mimetype', data: enc.encode(to.mime) }];
    // 名前は元の大きさの文字のまま (z.names() は小文字にそろえたもの。本文の xlink:href は大文字・小文字を分ける)
    for (const name of ZipReader.listEntries(buf).map(e => e.name.replaceAll('\\', '/').replace(/^\/+/, ''))) {
      if (/^mimetype$/i.test(name) || name.endsWith('/')) continue;
      if (/^content\.xml$/i.test(name)) { files.push({ name, data: enc.encode(standInBody(content, from, root.pre)) }); continue; }
      if (/^META-INF\/manifest\.xml$/i.test(name)) {
        const m = await z.text(name);
        if (m) {
          files.push({ name, data: enc.encode(m.replace(/(<[^>]*full-path="\/"[^>]*>)/, t => t.replace(/media-type="[^"]*"/, 'media-type="' + to.mime + '"'))) });
          continue;
        }
      }
      const b = await z.bytes(name);
      if (b) files.push({ name, data: b });
    }
    return { kind: to.kind, from, zip: storedZip(files) };
  } catch {
    return null;   // 読めないものは内蔵の読み取りに任せる (知らせはそちらが出す)
  }
}

/* 根の要素 (office:document) の開きの札。無ければ null */
function rootTag(text: string): { pre: string; tag: string; end: number } | null { return rootTagOf(text, 'document'); }
function rootTagOf(text: string, name: string): { pre: string; tag: string; end: number } | null {   // 頭の 64 KB から name の開始タグを探す (接頭辞・タグ・終わりの位置。無ければ null)
  const m = new RegExp('<([A-Za-z_][\\w.-]*:)?' + name + '(?=[\\s>])[^>]*>').exec(text.slice(0, 65536));
  if (!m) return null;
  return { pre: m[1] || '', tag: m[0], end: m.index + m[0].length };
}
const attr = (tag: string, name: string) => {   // タグの字から属性の値を取り出す (無ければ null)
  const m = new RegExp('\\s(?:[A-Za-z_][\\w.-]*:)?' + name + '\\s*=\\s*(["\'])([^"\']*)\\1').exec(tag);
  return m ? m[2] : null;
};
/* 根の直下の要素 (office:body など) を、開きから閉じまで切り出す。無ければ '' */
function section(text: string, from: number, pre: string, name: string): string {
  const open = new RegExp('<' + pre.replace(/[.]/g, '\\.') + name + '(?=[\\s/>])', 'g');
  open.lastIndex = from;
  const m = open.exec(text);
  if (!m) return '';
  const gt = text.indexOf('>', m.index);
  if (gt < 0) return '';
  if (text[gt - 1] === '/') return text.slice(m.index, gt + 1);
  const close = '</' + pre + name + '>';
  const end = text.lastIndexOf(close);
  if (end < gt) throw new Error('閉じていない ' + pre + name);
  return text.slice(m.index, end + close.length);
}
const MIME_EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/x-emf': 'emf', 'image/emf': 'emf',
  'image/x-wmf': 'wmf', 'image/wmf': 'wmf', 'image/bmp': 'bmp', 'image/tiff': 'tif', 'image/webp': 'webp', 'image/x-vclgraphic': 'svm'
};
/* バイト列の頭から画像の種類 (拡張子) を見る */
function sniffExt(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return 'png';
  if (b[0] === 0xFF && b[1] === 0xD8) return 'jpg';
  if (b[0] === 0x47 && b[1] === 0x49) return 'gif';
  if (b[0] === 0x42 && b[1] === 0x4D) return 'bmp';
  if (b[0] === 0xD7 && b[1] === 0xCD) return 'wmf';
  if (b[0] === 0x01 && b[1] === 0 && b[40] === 0x20 && b[41] === 0x45) return 'emf';
  if (b[0] === 0x56 && b[1] === 0x43 && b[2] === 0x4C) return 'svm';   // VCLMTF (LibreOffice の StarView Metafile)
  return 'bin';
}

/* 先頭のバイト列 (1 KB ほど) が 1 つの XML の OpenDocument か */
export function looksFlatOdfBytes(head: Uint8Array): boolean {
  const h = decodeXmlBytes(head.subarray(0, head.length & ~1)).replace(/^\uFEFF/, '');
  return /^\s*</.test(h) && looksFlatOdf(h);
}

export interface FlatOdfZip { kind: string; zip: Uint8Array; from?: string; }   // 【変更 0.3382】from: 代わりの種類で組み直した元の種類 (odg・odm)

/* 1 つの XML の OpenDocument のバイト列を ZIP にする。OpenDocument でない・組み直せないときは null */
export function flatOdfToZip(u8: Uint8Array): FlatOdfZip | null {
  let text = decodeXmlBytes(u8).replace(/^\uFEFF/, '');
  const root = rootTag(text);
  if (!root) return null;
  const mime0 = (attr(root.tag, 'mimetype') || '').trim();
  let kind = odfKindOfMime(mime0);
  if (!kind) return null;
  const pre = root.pre;
  // 【追加 0.3382】.fodg・.fodm は odp・odt の形にする (mimetype と本文の要素の名前を替える。埋め込みの部品は先に外すので替わらない)
  const from = STAND_IN[kind] ? kind : undefined;
  let mime = mime0;
  if (from) { mime = STAND_IN[from].mime; kind = STAND_IN[from].kind; }
  try {
    const files: { name: string; data: Uint8Array; type: string }[] = [];
    const enc = new TextEncoder();
    // 根の属性 (名前空間の宣言・office:version) は部品の根にそのまま写す。office:mimetype は外す
    let nsAttrs = root.tag.replace(/^<[^\s>]+/, '').replace(/\/?>$/, '').replace(/\s(?:[A-Za-z_][\w.-]*:)?mimetype\s*=\s*(["'])[^"']*\1/, '');
    if (!/\sxmlns:xlink\s*=/.test(nsAttrs)) nsAttrs += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
    const xlink = (/\sxmlns:([\w.-]+)\s*=\s*["']http:\/\/www\.w3\.org\/1999\/xlink["']/.exec(nsAttrs) || [])[1] || 'xlink';
    // 埋め込みのグラフ・数式 (draw:object の中の office:document) を Object N/ の部品にする (中の画像は下で Pictures/ に出す)
    let objN = 0;
    const objRe = new RegExp('(<([A-Za-z_][\\w.-]*:)?object(?=[\\s>])[^>]*)>\\s*(<' + pre + 'document\\b[\\s\\S]*?</' + pre + 'document>)\\s*</\\2object>', 'g');
    text = text.replace(objRe, (whole: string, open: string, _p: string, sub: string) => {
      const inner = flatOdfToZipParts(sub, pre);
      if (!inner) return whole;
      const dir = 'Object ' + (++objN);
      for (const f of inner.parts) files.push({ name: dir + '/' + f.name, data: f.data, type: f.type });
      files.push({ name: dir + '/', data: new Uint8Array(0), type: inner.mime });
      return open + ' ' + xlink + ':href="./' + dir + '" ' + xlink + ':type="simple" ' + xlink + ':show="embed" ' + xlink + ':actuate="onLoad"/>';
    });
    if (from) text = standInBody(text, from, pre);
    const parts = flatOdfToZipParts(text, pre, nsAttrs, xlink);
    if (!parts) return null;
    const manifest = '<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">' +
      '<manifest:file-entry manifest:full-path="/" manifest:media-type="' + mime.replace(/[<&"]/g, '') + '"/>' +
      [...parts.parts, ...files].map(f => '<manifest:file-entry manifest:full-path="' + f.name.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') + '" manifest:media-type="' + f.type.replace(/[<&"]/g, '') + '"/>').join('') +
      '</manifest:manifest>';
    const zip = storedZip([
      { name: 'mimetype', data: enc.encode(mime) },
      ...parts.parts, ...files.filter(f => !f.name.endsWith('/')),
      { name: 'META-INF/manifest.xml', data: enc.encode(manifest) }
    ]);
    return { kind, zip, from };
  } catch {
    return null;   // 切れた XML などは内蔵の読み取りに任せる (知らせはそちらが出す)
  }
}

/* 1 つの office:document の文字から部品 (content.xml など) を作る。根が無ければ null */
function flatOdfToZipParts(text: string, pre0: string, nsAttrs0?: string, xlink0?: string): { mime: string; parts: { name: string; data: Uint8Array; type: string }[] } | null {
  const root = rootTag(text);
  if (!root) return null;
  const pre = root.pre || pre0;
  const mime = (attr(root.tag, 'mimetype') || '').trim();
  let nsAttrs = nsAttrs0 ?? root.tag.replace(/^<[^\s>]+/, '').replace(/\/?>$/, '').replace(/\s(?:[A-Za-z_][\w.-]*:)?mimetype\s*=\s*(["'])[^"']*\1/, '');
  if (!/\sxmlns:xlink\s*=/.test(nsAttrs)) nsAttrs += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
  const xlink = xlink0 || (/\sxmlns:([\w.-]+)\s*=\s*["']http:\/\/www\.w3\.org\/1999\/xlink["']/.exec(nsAttrs) || [])[1] || 'xlink';
  const enc = new TextEncoder();
  const parts: { name: string; data: Uint8Array; type: string }[] = [];
  // base64 で入った画像・OLE (office:binary-data) を Pictures/ のファイルにして、親の要素に xlink:href を付ける
  let n = 0;
  const pics: { name: string; data: Uint8Array; type: string }[] = [];
  const binRe = new RegExp('<([A-Za-z_][\\w.-]*:[\\w.-]+)((?:\\s[^>]*?)?)>\\s*<' + pre + 'binary-data>([\\s\\S]*?)</' + pre + 'binary-data>', 'g');
  const fix = (s: string) => s.replace(binRe, (m, el: string, attrs: string, b64: string) => {   // 文書に埋め込んだ画像を外の部品に出し、参照に替える
    let bytes: Uint8Array;
    try { bytes = base64ToBytes(b64.replace(/[^A-Za-z0-9+/=]/g, '')); } catch { return m; }
    const mt = (attr(attrs, 'mime-type') || '').toLowerCase();
    const ext = MIME_EXT[mt] || sniffExt(bytes);
    const name = (/object-ole$/.test(el) ? 'Object ' : 'Pictures/') + 'qd' + (++n) + (/object-ole$/.test(el) ? '' : '.' + ext);
    pics.push({ name, data: bytes, type: mt || (ext === 'bin' ? 'application/octet-stream' : 'image/' + ext) });
    return '<' + el + attrs.replace(new RegExp('\\s' + xlink + ':(href|type|show|actuate)\\s*=\\s*(["\'])[^"\']*\\2', 'g'), '') +
      ' ' + xlink + ':href="' + name + '" ' + xlink + ':type="simple" ' + xlink + ':show="embed" ' + xlink + ':actuate="onLoad">';
  });
  const at = root.end;
  const sec = (name: string) => section(text, at, pre, name);   // その名前の節を取り出す
  const body = sec('body');
  if (!body) return null;
  const fonts = sec('font-face-decls'), auto = fix(sec('automatic-styles'));
  const head = (name: string) => '<?xml version="1.0" encoding="UTF-8"?>\n<' + pre + name + nsAttrs + '>';   // 部品の頭 (XML の宣言と名前空間)
  const tail = (name: string) => '</' + pre + name + '>';   // 部品の終わり
  const xml = (name: string, s: string) => parts.push({ name, data: enc.encode(s), type: 'text/xml' });   // XML の部品を足す
  xml('content.xml', head('document-content') + sec('scripts') + fonts + auto + fix(body) + tail('document-content'));
  xml('styles.xml', head('document-styles') + fonts + fix(sec('styles')) + auto + fix(sec('master-styles')) + tail('document-styles'));
  const meta = sec('meta'), settings = sec('settings');
  if (meta) xml('meta.xml', head('document-meta') + meta + tail('document-meta'));
  if (settings) xml('settings.xml', head('document-settings') + settings + tail('document-settings'));
  parts.push(...pics);
  return { mime, parts };
}
