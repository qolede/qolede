// =================================================================================================
// 【追加 0.12371】TeX・LaTeX・DVI の表示の部品 (rust/tex) の窓口 (作者の依頼「TeX LaTeX DVI MathML を表示可能に」)。
// DVI は PDF に組み直し (字体は同梱の AMSFonts)、LaTeX の文書は HTML と MathML にする。中身の仕事はすべて Rust で、ここは受け渡しだけ。
// 部品は初めて使うときに読む。字体は DVI を開いたときだけ読む。部品の中で止まったら (panic・メモリー不足の trap) 次は起こし直す。
// 呼び出し 1 回 (clear から答えを取るまで) の間は待たないので、順番待ちは要らない。
// =================================================================================================
import texWasmPack from '../../../vendor/tex/tex.wasm.br.b64.txt?pack';
import texFontsPack from '../../../vendor/texfonts/texfonts.bin.br.b64.txt?pack';
import { unpackGzipBase64 } from '../../../common/wasm/base64';
import { errorDetail, FormatError } from '../../../common/errors';
import { MD_WASM_KEEP_BYTES } from '../../../common/limits';

interface TexMod {   // 部品の口 (rust/tex/src/lib.rs)
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  set_fonts(n: number): number;
  clear(): void;
  add_file(name: number, n: number): void;
  add_image(name: number, n: number, w: number, h: number, comps: number): void;
  dvi_to_pdf(n: number): number;
  latex_to_html(n: number): void;
  out_ptr(): number; out_len(): number;
  info_ptr(): number; info_len(): number;
}
/* DVI に貼る画像 (JPEG)。comps は色の数 (1 か 3) */
export interface TexImage { name: string; jpeg: Uint8Array; w: number; h: number; comps: number }
export type TexInfo = Record<string, string[]>;   // 部品のお知らせ (種類 → 値の並び)

let mod: TexMod | null = null, fonts = false;
let modPromise: Promise<TexMod> | null = null, fontPromise: Promise<Uint8Array> | null = null;
function ready(): Promise<TexMod> {   // 部品を用意する (初めてか、止まった後だけ起こす)
  if (mod) return Promise.resolve(mod);
  if (!modPromise) {
    modPromise = (async () => {
      const m = (await WebAssembly.instantiate(await unpackGzipBase64(await texWasmPack()))).instance.exports as unknown as TexMod;
      fonts = false;
      return (mod = m);
    })();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}
function drop() { mod = null; modPromise = null; fonts = false; }   // 部品を放す (次は起こし直す)
function put(m: TexMod, ...parts: Uint8Array[]): number {   // 入力の置き場に並べて書き、長さを返す
  const n = parts.reduce((a, p) => a + p.length, 0);
  const p = m.alloc(n) >>> 0;
  if (!p) throw new FormatError('TeX の部品のメモリーが足りません。');
  const all = new Uint8Array(m.memory.buffer, p, n);
  let at = 0;
  for (const x of parts) { all.set(x, at); at += x.length; }
  return n;
}
// 文字を UTF-8 のバイト列に
const utf8 = (s: string) => new TextEncoder().encode(s);
function infoOf(m: TexMod): TexInfo {   // お知らせの行 (種類 タブ 値) を表にする
  const o: TexInfo = {};
  for (const l of new TextDecoder().decode(new Uint8Array(m.memory.buffer, m.info_ptr() >>> 0, m.info_len())).split('\n')) {
    const t = l.indexOf('\t');
    if (t > 0) (o[l.slice(0, t)] ??= []).push(l.slice(t + 1));
  }
  return o;
}
function run<T>(m: TexMod, f: () => T): T {   // 部品を動かす。止まったら放し、大きくなった記憶も放す
  try {
    m.clear();
    const r = f();
    m.clear();
    if (m.memory.buffer.byteLength > MD_WASM_KEEP_BYTES) drop();
    return r;
  } catch (e) {
    drop();
    if (e instanceof FormatError) throw e;
    throw new FormatError('TeX の部品が途中で止まりました (' + errorDetail(e, 120) + ')。');
  }
}

/* DVI を PDF にする。images は文書が使う画像 (名前は info.image のもの) */
export async function dviToPdf(dvi: Uint8Array, images: TexImage[] = []): Promise<{ pdf: Uint8Array<ArrayBuffer>; info: TexInfo }> {
  fontPromise ??= texFontsPack().then(p => unpackGzipBase64(p)).then(b => new Uint8Array(b));
  fontPromise.catch(() => { fontPromise = null; });
  const pack = await fontPromise;
  const m = await ready();
  return run(m, () => {
    if (!fonts) fonts = !!m.set_fonts(put(m, pack));
    for (const i of images) { const nm = utf8(i.name); m.add_image(nm.length, put(m, nm, i.jpeg), i.w, i.h, i.comps); }
    const st = m.dvi_to_pdf(put(m, dvi));
    if (st === 1) throw new FormatError('DVI として読めませんでした (壊れているか、DVI ではありません)。');
    if (st === 2) throw new FormatError('XeTeX の途中の出力 (XDV) は表示できません。PDF にしたものを開いてください。');
    if (st === 3) throw new FormatError('この DVI にはページがありません。');
    if (st) throw new FormatError('DVI の表示の字体を用意できませんでした。');
    const p = m.out_ptr() >>> 0;
    return { pdf: new Uint8Array(m.memory.buffer).slice(p, p + m.out_len()), info: infoOf(m) };
  });
}
/* LaTeX の文書を HTML (本文だけ) にする。files は \input などで読むファイル (名前 → 中身) */
export async function latexToHtml(text: string, files: Map<string, string>): Promise<{ html: string; info: TexInfo }> {
  const m = await ready();
  return run(m, () => {
    for (const [k, v] of files) { const nm = utf8(k); m.add_file(nm.length, put(m, nm, utf8(v))); }
    m.latex_to_html(put(m, utf8(text)));
    const p = m.out_ptr() >>> 0;
    return { html: new TextDecoder().decode(new Uint8Array(m.memory.buffer, p, m.out_len())).normalize('NFC'), info: infoOf(m) };   // アクセントは結合文字で来るので 1 字にまとめる
  });
}
