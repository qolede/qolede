// 【追加 0.9913】試験用: 箇条書きの番号の字 (0.9912 までの odt.ts の odfNumber と同じ呼び方) を、rust/kernels/src/odt.rs の odf_number で作る
// (番号の書き方 fmt・開始の番号 n の箇条書きが 1 段落だけの fodt を部品で読み、その印を返す)
import { takeResult, utf16Bytes, withKernels } from '../../src/common/wasm/kernels';
import { ODT_BLOCKS, ODT_DEPTH, ODT_NEST_TEXT, ODT_ROW_REPEAT, ODT_SPAN, ODT_TABLE_CELLS, ODT_TABLE_COLS } from '../../src/common/limits';

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
export function odfNumber(n: number, fmt: string): string {
  const xml = '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"' +
    ' xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" office:mimetype="application/vnd.oasis.opendocument.text"><office:automatic-styles>' +
    '<text:list-style style:name="L"><text:list-level-style-number text:level="1" style:num-format="' + esc(fmt) + '" text:start-value="' + String(n) + '"/></text:list-style>' +
    '</office:automatic-styles><office:body><office:text><text:list text:style-name="L"><text:list-item><text:p/></text:list-item></text:list></office:text></office:body></office:document>';
  const raw = withKernels((k, put) => {
    const c = put(utf16Bytes(xml));
    const lim = put(new Uint8Array(new Float64Array([ODT_BLOCKS, ODT_SPAN, ODT_DEPTH, ODT_TABLE_COLS, ODT_ROW_REPEAT, ODT_TABLE_CELLS, ODT_NEST_TEXT]).buffer));
    if (k.odt_read(c.ptr, xml.length, 0, 0, 0, 0, 1, lim.ptr) !== 0) throw new Error('odt_read');
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as { paras: { items: { text?: string }[] }[] };
  });
  const t = raw.paras[0]?.items[0]?.text ?? '';
  return t.endsWith('\u2002') ? t.slice(0, -1) : t;
}
