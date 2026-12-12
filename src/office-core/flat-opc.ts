// =================================================================================================
// 【追加 0.1136】1 つの XML に部品を並べた Office 文書 (フラット XML。Word・PowerPoint・Excel の「XML 文書」「XML プレゼンテーション」)
//
// Office 2007 以降の Word と PowerPoint は、docx・pptx と同じ部品 (word/document.xml など) を、ZIP に入れずに 1 つの XML
// (<pkg:package> の中の <pkg:part>) に並べて保存できる (拡張子 .xml、先頭に <?mso-application progid="Word.Document"?> など)。
// 部品の中身は XML (<pkg:xmlData>) か、base64 のバイト列 (<pkg:binaryData>。画像など)。
// 0.1135 までは、ただの XML として木で出していた。ここで部品を取り出して ZIP (圧縮しない) に入れ直し、docx・pptx・xlsx として開く。
// 部品の XML は、元の文字を切り出して使う (読み直して書き出すと、名前空間の宣言などが変わることがあるため)。
// =================================================================================================
import { crc32 } from '../common/crc32';
import { base64ToBytes } from '../common/base64';   // 【追加 0.1821】
import { decodeXmlBytes } from '../common/text-encoding';   // 【変更 0.1563】0.1562 までは prelude の (BOM だけを見る) もの   // 【変更 0.1138】0.1136 は同じ働きの関数をここに持っていた
import { isSpreadsheetMl } from './xmlss';   // 【追加 0.1137】

/** 先頭の文字 (数 KB) から、フラット XML の Office 文書の種類を見分ける。違えば null */
export function flatOpcKind(head: string): 'docx' | 'pptx' | 'xlsx' | null {
  const h = head.replace(/^﻿/, '');
  if (!/<(?:[\w.-]+:)?package\b[^>]*xmlns(?::[\w.-]+)?="http:\/\/schemas\.microsoft\.com\/office\/2006\/xmlPackage"/.test(h)) return null;
  const p = /<\?mso-application\s+progid="([\w.]+)"/.exec(h);
  const id = p ? p[1] : '';
  if (/^Word\./.test(id)) return 'docx';
  if (/^PowerPoint\./.test(id)) return 'pptx';
  if (/^Excel\./.test(id)) return 'xlsx';
  // progid が無いときは、本体の部品の名前で見る
  if (/name="\/word\/document\.xml"/.test(h)) return 'docx';
  if (/name="\/ppt\/presentation\.xml"/.test(h)) return 'pptx';
  if (/name="\/xl\/workbook\.xml"/.test(h)) return 'xlsx';
  return null;
}

/** 取り出した部品 (名前は先頭の / を外したもの) */
export interface FlatPart { name: string; type: string; data: Uint8Array }

const attrOf = (tag: string, name: string) => {
  const m = new RegExp('\\s(?:[\\w.-]+:)?' + name + '="([^"]*)"').exec(tag);
  return m ? m[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : '';
};
// 【変更 0.1821】base64 は common/base64 で解く (0.1820 までは atob の写し。31 回目のレビュー F1)。base64 でない字は今までどおり先に除く
const b64 = (s: string) => base64ToBytes(s.replace(/[^A-Za-z0-9+/=]/g, ''));

/** フラット XML の文字から部品を取り出す。部品が 1 つも無ければ例外 */
export function flatOpcParts(text: string): FlatPart[] {
  const root = /<([\w.-]+:)?package\b/.exec(text);
  if (!root) throw new Error('フラット XML の package がありません');
  const pre = root[1] || '';
  const enc = new TextEncoder();
  const parts: FlatPart[] = [];
  const open = new RegExp('<' + pre + 'part\\b[^>]*>', 'g');
  const close = '</' + pre + 'part>';
  let m: RegExpExecArray | null;
  while ((m = open.exec(text))) {
    const end = text.indexOf(close, open.lastIndex);
    if (end < 0) break;
    const body = text.slice(open.lastIndex, end);
    open.lastIndex = end + close.length;
    const name = attrOf(m[0], 'name').replace(/^\/+/, '');
    if (!name || name.includes('..')) continue;
    const type = attrOf(m[0], 'contentType');
    const xs = body.indexOf('<' + pre + 'xmlData'), bs = body.indexOf('<' + pre + 'binaryData');
    let data: Uint8Array | null = null;
    if (xs >= 0) {
      const a = body.indexOf('>', xs) + 1, b = body.lastIndexOf('</' + pre + 'xmlData>');
      if (a > 0 && b >= a) data = enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + body.slice(a, b).trim());
    } else if (bs >= 0) {
      const a = body.indexOf('>', bs) + 1, b = body.lastIndexOf('</' + pre + 'binaryData>');
      if (a > 0 && b >= a) data = b64(body.slice(a, b));
    }
    if (data) parts.push({ name, type, data });
  }
  if (!parts.length) throw new Error('フラット XML に部品がありません');
  return parts;
}

/** 部品を、圧縮しない ZIP (Office Open XML の包み) にする。[Content_Types].xml は部品の種類から作る */
export function partsToZip(parts: FlatPart[]): Uint8Array {
  const enc = new TextEncoder();
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    parts.filter(p => p.type).map(p => '<Override PartName="/' + esc(p.name) + '" ContentType="' + esc(p.type) + '"/>').join('') + '</Types>';
  const files = [{ name: '[Content_Types].xml', data: enc.encode(ct) }, ...parts.filter(p => p.name !== '[Content_Types].xml')];
  const local: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const h = new Uint8Array(30 + nm.length), hv = new DataView(h.buffer);
    hv.setUint32(0, 0x04034b50, true); hv.setUint16(4, 20, true); hv.setUint16(6, 0x0800, true);   // UTF-8 の名前
    hv.setUint32(14, crc, true); hv.setUint32(18, n, true); hv.setUint32(22, n, true); hv.setUint16(26, nm.length, true);
    h.set(nm, 30);
    const c = new Uint8Array(46 + nm.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, n, true); cv.setUint32(24, n, true); cv.setUint16(28, nm.length, true); cv.setUint32(42, off, true);
    c.set(nm, 46);
    local.push(h, f.data); central.push(c);
    off += h.length + n;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
  const out = new Uint8Array(off + cdSize + 22);
  let p = 0;
  for (const x of [...local, ...central, e]) { out.set(x, p); p += x.length; }
  return out;
}

/** 先頭のバイト列 (8 KB ほど) から、フラット XML の Office 文書の種類を見分ける (UTF-8・UTF-16) */
export function flatOpcKindOf(head: Uint8Array): 'docx' | 'pptx' | 'xlsx' | null {
  return flatOpcKind(decodeXmlBytes(head.subarray(0, 8192 & ~1)));
}

/** 【追加 0.1138】先頭の文字 (数 KB) が Word 2003 の XML 文書 (<w:wordDocument>) か */
export function isWordMl2003(head: string): boolean {
  const h = head.replace(/^\uFEFF/, '');
  return /<(?:[\w.-]+:)?wordDocument\b[^>]*xmlns(?::[\w.-]+)?="http:\/\/schemas\.microsoft\.com\/office\/word\/2003\/wordml"/.test(h);
}

/** 【追加 0.2934】先頭を見て MS Project の XML (MSPDI) か (根が http://schemas.microsoft.com/project の Project) */
export function isMspdi(head: string): boolean {
  const m = /<(?:[\w.-]+:)?Project\b[^>]*>/.exec(head.replace(/<\?[^]*?\?>|<!--[^]*?-->/g, ''));
  return !!m && /xmlns(?::[\w.-]+)?\s*=\s*["']http:\/\/schemas\.microsoft\.com\/project["']/.test(m[0]);
}

/** 【追加 0.1137】.xml の Office 文書の種類 (フラット XML は docx・pptx・xlsx、XML スプレッドシート 2003 は xmlss)。違えば null。
 * 【変更 0.1138】Word 2003 の XML 文書は wordml */
export function officeXmlKindOf(head: Uint8Array): 'docx' | 'pptx' | 'xlsx' | 'xmlss' | 'wordml' | 'mspdi' | null {
  const h = decodeXmlBytes(head.subarray(0, 8192 & ~1));
  return flatOpcKind(h) || (isSpreadsheetMl(h) ? 'xmlss' : (isWordMl2003(h) ? 'wordml' : (isMspdi(h) ? 'mspdi' : null)));   // 【変更 0.2934】MS Project の XML (mspdi)
}

/** フラット XML のバイト列を、docx・pptx・xlsx の ZIP にする (種類が違えば null) */
export function flatOpcToZip(u8: Uint8Array): { kind: 'docx' | 'pptx' | 'xlsx'; zip: Uint8Array } | null {
  const kind = flatOpcKindOf(u8);
  if (!kind) return null;
  return { kind, zip: partsToZip(flatOpcParts(decodeXmlBytes(u8))) };
}
