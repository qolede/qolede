// 【追加 0.443】Markdown を HTML にする (MdRender)。主表示 (formats/text/text-view) と縮小画像 (shell/thumbnails) が使う。
// 0.442 までは 03-thumbnails.ts の中にあり、主表示が縮小画像のファイルを、縮小画像が主表示のファイルを互いに読んでいた。
// 中身は変えずに移した。
// =================================================================================================
// 【追加 0.183】Markdown を整形して表示する (md・markdown)
//
// 【変更 0.189】自前の読み取りをやめ、同梱の markdown-it (0.278 から 14.3.3、0.829 から 15.0.3、0.5762 から 15.1.0。id="qd-markdown-it") で HTML にする。
//   CommonMark に沿い、表・取り消し線・チェック付き箇条書き・脚注・参照リンク・文字参照にも対応。
//   日本語の強調 (**「重要」**です) は markdown-it-cjk-friendly (0.828 までは前身の markdown-it-cj-friendly) で正しく太字にする。
//   自前の版は "[a](" の繰り返しなどで長さの 2 乗の時間がかかり、画面が固まることがあった。
// 文書の中の HTML はそのまま文字として出す (<br> だけは改行にする)。スクリプトは動かない。
// リンクは http・https・mailto だけを新しいタブで開く。画像は読み込まず、代わりの文字を出す。
//
// 【変更 0.10001】markdown-it (JS) をやめ、rust/md (comrak 1.4.0、BSD-2-Clause、純 Rust) を WebAssembly にしたもの
// (npm run wasm -- --only md、src/vendor/md/md.wasm.br.b64.txt) で HTML にする。作者の決定 (2026-12-19、同梱の JS 部品を
// Rust の OSS に換える検討の後)。HTML の印 (リンク・相対リンク・画像の代わりの文字・脚注・チェック付き箇条書き・表・コード・
// 先頭の --- の設定・<br>・コメント) は 0.9992 までと同じものを Rust の側 (rust/md/src/render.rs) で書く。
// 読み方の手直しは rust/patches/comrak (README_qolede.txt)。前の出力との比べは tests/unit/wasm-md-10001.test.ts。
// 部品は初めて整形するときに読む (ready)。部品の中で止まったら (panic・メモリー不足の trap) 次は起こし直し、
// 呼ぶ側 (text-view) は文字のまま出す。
// =================================================================================================
import mdWasmPack from '../../../vendor/md/md.wasm.br.b64.txt?pack';
import { unpackGzipBase64 } from '../../../common/wasm/base64';
import { MD_WASM_KEEP_BYTES } from '../../../common/limits';   // 部品のメモリーは縮まないので、これより大きくなったら部品ごと放す (次は起こし直す)

interface MdMod {   // Markdown の部品の口
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  render(n: number, seq: number): number;
  out_ptr(): number;
  out_len(): number;
}
let mdMod: MdMod | null = null;
let mdPromise: Promise<MdMod> | null = null;
export const MdRender = {
  esc(s: unknown) { return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'); },   // HTML の特別な字を置き換える
  HR: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  OK_URL: /^(https?:|mailto:)/i,
  // 【追加 0.978】成果品の中のファイルへの相対リンク (スキームも // も # も無いもの)。【変更 0.10001】リンクを通すかの判断は
  // rust/md/src/url.rs (validate_link) が同じ決まりで行う。ここは text-view が押されたリンクを解くときと試験が使う
  REL: /^(?![a-z][a-z0-9+.-]*:)(?!\/\/)(?!#)[^\s<>"']+$/i,
  // 相対リンク rel を、リンクを書いたファイルの id (成果品の中のパス) から解いて、成果品の中のパスにする。外へ出るなら null
  resolveRel(fromId: string, rel: string): string | null {
    let r = String(rel || '').split('#')[0].split('?')[0];
    try { r = decodeURIComponent(r); } catch { /* そのまま */ }
    r = r.replaceAll('\\', '/');
    const base = r.startsWith('/') ? [] : String(fromId || '').split('/').slice(0, -1);
    for (const part of r.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { if (!base.length) return null; base.pop(); } else base.push(part);
    }
    return base.length ? base.join('/') : null;
  },
  // 【追加 0.10001】部品を用意する (初めの 1 回だけ読む)。render の前に待つ
  ready(): Promise<void> {
    if (mdMod) return Promise.resolve();
    if (!mdPromise) {
      mdPromise = (async () => (mdMod = (await WebAssembly.instantiate(await unpackGzipBase64(await mdWasmPack()))).instance.exports as unknown as MdMod))();
      mdPromise.catch(() => { mdPromise = null; });
    }
    return mdPromise.then(() => undefined);
  },
  // Markdown を HTML にする (先頭の --- で囲んだ設定はコードの塊として出す。BOM・CRLF も部品の側で扱う)。ready() を待ってから呼ぶ
  render(text: string) {
    const m = mdMod;
    if (!m) throw new Error('Markdown の部品が読み込まれていません');
    // 脚注の id が画面の他の部品と重ならないよう、文書ごとの印を付ける (qdmd<seq>)
    const seq = ++MdRender.seq;
    try {
      const u = new TextEncoder().encode(String(text));
      const p = m.alloc(u.length) >>> 0;
      if (!p) throw new Error('Markdown の部品のメモリーが足りません');
      new Uint8Array(m.memory.buffer).set(u, p);
      m.render(u.length, seq);
      const html = new TextDecoder().decode(new Uint8Array(m.memory.buffer, m.out_ptr() >>> 0, m.out_len() >>> 0));
      if (m.memory.buffer.byteLength > MD_WASM_KEEP_BYTES) { mdMod = null; mdPromise = null; }
      return html;
    } catch (e) {
      // 部品の中で止まった (trap) ら、メモリーが中途半端なので部品ごと捨てる
      mdMod = null; mdPromise = null;
      throw e;
    }
  },
  seq: 0
};
