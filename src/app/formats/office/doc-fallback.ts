// =================================================================================================
// 【追加 0.1085】Word 97-2003 (.doc) の 3 番目の予備の読み取り (DocFallback)
//
// .doc は、まず表示用ライブラリの旧形式の読み (@silurus/ooxml-legacy-office)、断られたら内蔵の読み取り (OfficeCore の readDoc) で開く。
// その両方が開けなかったときだけ、同梱の @file-viewer/doc 3.4.5 (【変更 0.14001】0.13991 までは 3.4.3。【変更 0.12041】0.12031 までは 3.4.2。【変更 0.5762】0.5761 までは 3.4.0。【変更 0.1695】0.1694 までは 3.3.7。MIT。src/html/23-docjs-note.html) で読んで HTML に描く。
// Apache POI の試験用の .doc 159 件では、内蔵の読み取りが開けなかった 9 件 (暗号化・壊れたもの・Word 2.0) はこの部品も開けず、
// 今のところこれで新たに開けるものは見つかっていない。内蔵の読み取りが壊れやすい所 (細工した文書など) の備え。
//
// ・部品は、この予備の読み取りを使うときに初めて展開する (src/vendor/docjs、tools/docjs-pack.mjs。起動時には読まない)。
// ・描いた HTML は、スクリプトの動かない iframe (sandbox。allow-scripts を付けない) に入れ、中の CSP で外への読み込みを
//   すべて止める (default-src 'none'。画像は data: だけ)。部品の HTML は style 属性を使うので、アプリのサニタイザ
//   (style を通さない。src/common/text/sanitize.ts) は通さず、iframe で囲う。リンクは部品が外し (externalLinkPolicy 'block')、押せない。
// ・iframe の高さは中身に合わせる (allow-same-origin で外から測る。スクリプトは中で動かない)。用紙 1 枚の形 (.ofd-page) で出す。
// =================================================================================================
import { bundled, bundledDataUrl, importBundled } from '../../../common/wasm/bundled-code';
import { OfficeCore } from '../../../office-core/index';
import type { DocProps } from '../../../office-core/common/cfb';
import docGz from '../../../vendor/docjs/docjs.mjs.br.b64.txt?pack';
import { unpackGzipBase64 } from '../../../common/wasm/base64';   // 【追加 0.1241】

interface DocJsRender { html: string; css: string; layoutPages?: { width: number; height: number; html: string }[]; warnings: unknown[] }   // 予備の部品が返す HTML
interface DocJs {   // 予備の部品のうち使う口
  parseMsDoc(b: ArrayBuffer, o?: object): { meta?: { counts?: { paragraphs?: number } } };   // 古い Word を読む
  renderMsDoc(p: unknown, o?: object): DocJsRender;
}
const unpack = unpackGzipBase64;   // 【変更 0.1562】common/base64 の 1 つを使う (0.1561 まではここに同じ 1 行を持っていた)
let modPromise: Promise<DocJs> | null = null;
async function startDocJs(): Promise<DocJs> {   // .doc の予備の読み取り (同梱の JS) を読み込む
  const g = await unpack(await docGz());
  return await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g)))) as DocJs;
}
function docJs() { if (!modPromise) { modPromise = startDocJs(); modPromise.catch(() => { modPromise = null; }); } return modPromise; }   // .doc の予備の読み取り (初めてのときだけ読み込む。失敗したら次に読み直す)

/* iframe の中の CSP。外への読み込みをすべて止め、画像・書体は data: だけ、CSS は中に書いたものだけ */
export const DOC_FRAME_CSP = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'";
/* 部品の HTML と CSS を、iframe の srcdoc に入れる 1 つの文書にする */
export function docFrameDocument(html: string, css: string): string {
  const style = (css || '').replace(/<\/style/gi, '<\\/style');
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + DOC_FRAME_CSP + '">' +
    '<style>html,body{margin:0;background:#fff;color:#000;font-family:"Yu Mincho","游明朝","MS Mincho",serif}' + style + '</style></head><body>' + html + '</body></html>';
}
/* 部品の例外を、利用者に見せる文にする */
export function docErrorText(e: unknown): string {
  const m = String((e as { message?: string } | null)?.message || '');
  if (/encrypt/i.test(m)) return 'パスワードで保護 (暗号化) されているため表示できません。';
  return 'この Word のファイルは、予備の読み取りでも開けませんでした' + (m ? ' (' + m.slice(0, 60) + ')' : '') + '。';
}

export const DocFallback = {
  /* .doc を読み、内蔵の読み取りの文書と同じ形 (kind 'word'・render・destroy) で返す */
  async open(buf: ArrayBuffer, info: DocProps | null) {
    const m = await docJs();
    let r: DocJsRender;
    try { r = m.renderMsDoc(m.parseMsDoc(buf.slice(0)), { externalLinkPolicy: 'block', externalResourcePolicy: 'block' }); }
    catch (e) { throw new OfficeCore.OfficeError(docErrorText(e)); }
    const width = Math.round(r.layoutPages?.[0]?.width || 794);
    let frame: HTMLIFrameElement | null = null;
    let ro: ResizeObserver | null = null;
    return {
      kind: 'word', format: 'doc', info: info || {}, pages: 1, lib: 'docjs',
      async render(box: HTMLElement) {   // 文書を枠 (iframe) の中に出す
        const sec = document.createElement('section');
        sec.className = 'ofd-page oc-doc-frame';
        sec.style.width = width + 'px';
        const f = document.createElement('iframe');
        frame = f;
        f.setAttribute('sandbox', 'allow-same-origin');   // スクリプト・フォーム・ポップアップは動かない
        f.setAttribute('referrerpolicy', 'no-referrer');
        f.title = 'Word 文書 (予備の読み取り)';
        f.srcdoc = docFrameDocument(r.layoutPages?.[0]?.html || r.html, r.css);
        sec.appendChild(f);
        box.appendChild(sec);
        await new Promise<void>(res => { f.addEventListener('load', () => res(), { once: true }); setTimeout(res, 3000); });
        const fit = () => {   // 枠の高さを中の文書に合わせる
          const d = f.contentDocument;
          if (d?.documentElement) f.style.height = Math.max(200, d.documentElement.scrollHeight) + 'px';
        };
        fit();
        const d = f.contentDocument;
        if (d?.body && typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(fit); ro.observe(d.body); }
      },
      destroy() {   // 枠と見張りを片付ける
        if (ro) ro.disconnect();
        if (frame) { frame.srcdoc = ''; frame.remove(); frame = null; }
      },
    };
  },
};
