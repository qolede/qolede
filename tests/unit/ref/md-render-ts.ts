// 【追加 0.10001】0.9992 までの src/app/formats/text/md-render.ts (markdown-it 15.1.0 で整形する版) を凍結したもの。
// tests/unit/wasm-md-10001.test.ts が今の rust/md と出力を比べるためだけに使う。変えたのは部品の読み方だけ
// (window.QdMarkdownIt の代わりに devDependencies の markdown-it と追加部品を import する)。
import MarkdownIt from 'markdown-it';
import cjkFriendly from 'markdown-it-cjk-friendly';
import taskLists from 'markdown-it-task-lists';
import footnote from 'markdown-it-footnote';
// 【追加 0.443】Markdown を HTML にする (MdRender)。主表示 (formats/text/text-view) と縮小画像 (shell/thumbnails) が使う。
// 0.442 までは 03-thumbnails.ts の中にあり、主表示が縮小画像のファイルを、縮小画像が主表示のファイルを互いに読んでいた。
// 中身は変えずに移した。
/** markdown-it の規則が受け取るもの (markdown-it には型の宣言が無いので any) */
type MdRule = (tokens: any[], i: number, opts: any, env: any, self: any) => string;
// =================================================================================================
// 【追加 0.183】Markdown を整形して表示する (md・markdown)
//
// 【変更 0.189】自前の読み取りをやめ、同梱の markdown-it (0.278 から 14.3.3、0.829 から 15.0.3、0.5762 から 15.1.0。id="qd-markdown-it") で HTML にする。
//   CommonMark に沿い、表・取り消し線・チェック付き箇条書き・脚注・参照リンク・文字参照にも対応。
//   日本語の強調 (**「重要」**です) は markdown-it-cjk-friendly (0.828 までは前身の markdown-it-cj-friendly) で正しく太字にする。
//   自前の版は "[a](" の繰り返しなどで長さの 2 乗の時間がかかり、画面が固まることがあった。
// 文書の中の HTML はそのまま文字として出す (<br> だけは改行にする)。スクリプトは動かない。
// リンクは http・https・mailto だけを新しいタブで開く。画像は読み込まず、代わりの文字を出す。
// =================================================================================================
/** 【追加 0.803】インラインのトークンを平文にする (エスケープはしない。呼ぶ側で escapeHtml する) */
function mdPlain(toks: { type: string; content: string; children: unknown[] | null }[]): string {
  let s = '';
  for (const t of toks) {
    if (t.type === 'softbreak') s += ' ';
    else if (t.type === 'hardbreak') s += '\n';
    else if (t.children?.length) s += mdPlain(t.children as typeof toks);
    else s += t.content || '';
  }
  return s;
}
export const OldMdRender = {
  esc(s: unknown) { return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'); },
  HR: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  OK_URL: /^(https?:|mailto:)/i,
  // 【追加 0.978】成果品の中のファイルへの相対リンク (スキームも // も # も無いもの)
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
  md: null as any,   // markdown-it の部品 (型の宣言が無い)
  // markdown-it を一度だけ用意する (src/common/wasm/vendor.ts が window.QdMarkdownIt を置く。0.302 までは script#qd-markdown-it)
  engine() {
    if (OldMdRender.md) return OldMdRender.md;
    const lib = { MarkdownIt, cjkFriendly, taskLists, footnote };
    const md = new lib.MarkdownIt({ html: false, linkify: true, breaks: false, typographer: false });
    md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });   // http://・https://・mailto: の付いたものだけ
    // 【削除 0.829】0.189 から、URL のすぐ後に和文の句読点・括弧が続くとき (https://example.jp/a。参照) にそこで URL を切る
    // 処理を linkify の match に被せていた (linkify-it 5 は「。」「、」「（」なども URL の一部とみなしたため)。
    // markdown-it 15 の linkify-it 6 は自分でそこで切るので外した (処理のあり・なしで出力が同じことを確かめた)。
    md.use(lib.cjkFriendly).use(lib.taskLists).use(lib.footnote);   // 【変更 0.829】cj-friendly (非推奨) を後継の cjk-friendly に替えた
    // リンク・画像の行き先: http・https・mailto だけ通す (画像は下で代わりの文字にする。data: も描かない)
    // 【変更 0.978】成果品の中のファイルへの相対リンク (週報.txt・../DOC/a.pdf など) も通す。外へは出ず、押すとそのファイルを開く (OldMdRender.REL)
    md.validateLink = (url: string) => OldMdRender.OK_URL.test(String(url).trim()) || /^data:image\//i.test(String(url).trim()) || OldMdRender.REL.test(String(url).trim());
    const esc = md.utils.escapeHtml;
    const r = md.renderer.rules;
    r.image = ((tokens, i, _opts, _env, _self) => {
      const tok = tokens[i];
      const src = tok.attrGet('src') || '';
      // 【変更 0.803】代わりの文字は子のトークンを全部たどって平文にする (文字参照・インラインのコード・入れ子の画像も)。0.766 までは
      // renderInlineAsText が text と image だけを拾い、「A &amp; B」が「A  B」、「寸法 `A-1` mm」が「寸法  mm」になった (0.680 のレビューの Markdown 画像代替文字)
      const alt = mdPlain(tok.children || []);
      return '<span class="md-img" title="画像は表示しません: ' + esc(src.slice(0, 300)) + '">🖼 ' + esc(alt || src.slice(0, 300)) + '</span>';
    }) as MdRule;
    r.link_open = ((tokens, i, opts, _env, self) => {
      const tok = tokens[i];
      const href = tok.attrGet('href') || '';
      if (/^data:/i.test(href)) { tok.attrs = [['class', 'md-link']]; return '<span class="md-link">'; }
      // 【追加 0.978】相対リンクは、押すと成果品の中のそのファイルを開くリンクにする (formats/text/text-view が押されたときに探す)
      if (!OldMdRender.OK_URL.test(href) && OldMdRender.REL.test(href)) {
        tok.attrs = [['href', '#'], ['class', 'md-rel'], ['data-qd-rel', href], ['title', '成果品の中のファイルを開く: ' + md.normalizeLinkText(href)]];
        return self.renderToken(tokens, i, opts);
      }
      tok.attrSet('target', '_blank');
      tok.attrSet('rel', 'noopener noreferrer');
      tok.attrSet('title', md.normalizeLinkText(href));
      return self.renderToken(tokens, i, opts);
    }) as MdRule;
    r.link_close = ((tokens, i, _opts, _env, _self) => {
      for (let k = i - 1; k >= 0; k--) {
        if (tokens[k].type === 'link_open' && tokens[k].level === tokens[i].level) return tokens[k].attrGet('class') === 'md-link' ? '</span>' : '</a>';
      }
      return '</a>';
    }) as MdRule;
    const fence = (tokens: any[], i: number) => '<pre class="md-code"><code>' + esc(tokens[i].content.replace(/\n$/, '')) + '</code></pre>\n';
    r.fence = fence;
    r.code_block = fence;
    r.table_open = () => '<div class="md-table"><table>\n';
    r.table_close = () => '</table></div>\n';
    // 文書の中の <br> だけは改行にする (表の中の改行によく使われる。他の HTML は文字のまま)
    md.inline.ruler.before('autolink', 'qd_br', (state: any, silent: boolean) => {
      if (state.src.charCodeAt(state.pos) !== 0x3C) return false;
      const m = /^<br\s*\/?>/i.exec(state.src.slice(state.pos, state.pos + 8));
      if (!m) return false;
      if (!silent) state.push('hardbreak', 'br', 0);
      state.pos += m[0].length;
      return true;
    });
    // 【変更 0.200】HTML のコメント (<!-- … -->) は出さない。0.199 までは解析の前に文書全体から
    // 正規表現で消していたため、コードの塊やインラインコードの中のコメント (HTML・XML の説明の
    // コード例) まで消えていた (コードレビュー_0193・0199)。markdown-it の規則にすると、コードは
    // 先に切り出されるので中には届かない。
    //   ブロック: 行頭 (字下げ 3 文字まで) の <!-- から --> までの塊。--> の後ろに文が続くなら段落として扱う。
    //   閉じの無い <!-- は文字のまま出す。
    //   インライン: 文中の <!-- … -->。
    // 【変更 0.209】閉じの --> を探した結果を覚えておく。閉じの無い <!-- が何万も並ぶと、
    // そのたびに文書の終わりまで探し直して、200 KB の文書で 40 秒ほど固まっていた。
    //   ある位置から探して無ければ、それより後ろから探しても無い。
    //   ある位置から探して c で見つかれば、その位置と c のあいだから探しても c。
    const closeAt = (state: any, from: number) => {
      const k = state.__qdClose || (state.__qdClose = { none: Infinity, from: -1, at: -1 });
      if (from >= k.none) return -1;
      if (from >= k.from && from <= k.at) return k.at;
      const c = state.src.indexOf('-->', from);
      if (c < 0) k.none = Math.min(k.none, from); else { k.from = from; k.at = c; }
      return c;
    };
    md.block.ruler.before('paragraph', 'qd_comment', (state: any, start: number, end: number, silent: boolean) => {
      const pos = state.bMarks[start] + state.tShift[start];
      if (state.sCount[start] - state.blkIndent >= 4) return false;
      if (state.src.slice(pos, pos + 4) !== '<!--') return false;
      const close = closeAt(state, pos + 4);
      if (close < 0) return false;   // 閉じが無ければ文字のまま出す (0.199 までと同じ)
      let line = start;
      while (line < end - 1 && state.eMarks[line] < close + 3) line++;
      if (state.eMarks[line] < close + 3) return false;   // この塊 (引用・箇条書きの中など) の外で閉じている
      if (state.src.slice(close + 3, state.eMarks[line]).trim()) return false;
      if (silent) return true;
      state.line = line + 1;
      return true;
    }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
    md.inline.ruler.before('autolink', 'qd_comment', (state: any) => {
      if (state.src.charCodeAt(state.pos) !== 0x3C || state.src.slice(state.pos, state.pos + 4) !== '<!--') return false;
      const e = closeAt(state, state.pos + 4);
      if (e < 0) return false;
      state.pos = e + 3;
      return true;
    });
    OldMdRender.md = md;
    return md;
  },
  // Markdown を HTML にする (先頭の --- の設定はコードの塊として出す)
  render(text: string) {
    let src = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');   // コメントは engine() の規則で消す (0.200)
    let head = '';
    // 先頭の --- で囲んだ設定 (YAML) は、コードの塊として出す
    const lines = src.split('\n', 82);
    if (/^---\s*$/.test(lines[0] || '')) {
      const k = lines.findIndex((l, i) => i > 0 && i < 80 && /^(---|\.\.\.)\s*$/.test(l));
      if (k > 0) {
        head = '<pre class="md-code md-front"><code>' + OldMdRender.esc(lines.slice(1, k).join('\n')) + '</code></pre>';
        let p = 0;
        for (let n = 0; n <= k; n++) p = src.indexOf('\n', p) + 1;
        src = p > 0 ? src.slice(p) : '';
      }
    }
    // 脚注の id が画面の他の部品と重ならないよう、文書ごとの印を付ける
    return head + OldMdRender.engine().render(src, { docId: 'qdmd' + (++OldMdRender.seq) });
  },
  seq: 0
};
