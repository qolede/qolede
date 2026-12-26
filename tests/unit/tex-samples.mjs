// 【追加 0.17171】TeX の試験の見本をその場で作る (tests/unit/tex-17171.test.ts と tests/regress/tex-smoke.mjs が使う)
import zlib from 'node:zlib';
const PT = 65536;   // 1 pt = 65536 sp
const be = (v, n) => Array.from({ length: n }, (_, i) => Math.floor(v / 256 ** (n - 1 - i)) & 255);
const signed = (v, n) => be(v < 0 ? v + 256 ** n : v, n);
const ascii = s => Array.from(s, c => c.charCodeAt(0));
export const dvi = {   // 命令 1 つぶんのバイト
  font: (k, name, pt) => [243, k, ...be(0, 4), ...be(pt * PT, 4), ...be(pt * PT, 4), 0, name.length, ...ascii(name)],
  use: k => [171 + k],
  text: ascii,
  wide: codes => codes.flatMap(c => [129, ...be(c, 2)]),   // 2 バイトの字 (set2)
  right: pt => [146, ...signed(Math.round(pt * PT), 4)],
  down: pt => [160, ...signed(Math.round(pt * PT), 4)],
  rule: (h, w) => [132, ...be(Math.round(h * PT), 4), ...be(Math.round(w * PT), 4)],
  special: s => [239, s.length, ...ascii(s)],
  push: [141], pop: [142],
};
/* ページの命令の並びから DVI を作る。id は末尾の識別 (3 は縦組みの pTeX) */
export function makeDvi(pages, { id = 2, comment = ' TeX output 2026.01.02:0304' } = {}) {
  const out = [247, 2, ...be(25400000, 4), ...be(473628672, 4), ...be(1000, 4), comment.length, ...ascii(comment)];
  let prev = -1;
  pages.forEach((p, i) => {
    const at = out.length;
    out.push(139, ...be(i + 1, 4), ...Array(36).fill(0), ...signed(prev, 4), ...p.flat(), 140);
    prev = at;
  });
  const post = out.length;
  out.push(248, ...signed(prev, 4), ...be(25400000, 4), ...be(473628672, 4), ...be(1000, 4), ...be(700 * PT, 4), ...be(500 * PT, 4), 0, 8, ...be(pages.length, 2), 249, ...be(post, 4), id);
  while (out.length % 4 || out.length < post + 38) out.push(223);
  out.push(223, 223, 223, 223);
  return Uint8Array.from(out);
}
/* 40 × 20 の青い PNG */
export function samplePng() {
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t, 'latin1'), d]); return Buffer.concat([Buffer.from(be(d.length, 4)), b, Buffer.from(be(zlib.crc32(b), 4))]); };
  const row = Buffer.from([0, ...Array(40).fill([0, 0, 255]).flat()]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([...be(40, 4), ...be(20, 4), 8, 2, 0, 0, 0])),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(20).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
/* 2 ページの見本: 欧文・数式の記号・日本語 (JIS の番号)・画像・色・罫線 */
export function sampleDvi() {
  return makeDvi([
    [dvi.font(0, 'cmr10', 10), dvi.font(1, 'cmmi10', 10), dvi.font(2, 'min10', 10), dvi.push, dvi.down(20), dvi.use(0), dvi.text('Hello'), dvi.right(5), dvi.use(1), dvi.text('xy'), dvi.pop,
      dvi.push, dvi.down(50), dvi.use(2), dvi.wide([0x4A73, 0x3970, 0x3D71]), dvi.pop,   // 報告書
      dvi.push, dvi.down(70), dvi.special('color push rgb 1 0 0'), dvi.rule(2, 100), dvi.special('color pop'), dvi.pop,
      dvi.push, dvi.down(200), dvi.special('PSfile="fig.eps" llx=0 lly=0 urx=100 ury=50 rwi=1000 '), dvi.pop,
      dvi.push, dvi.down(300), dvi.special('PSfile="none.eps" llx=0 lly=0 urx=100 ury=50 rwi=1000 '), dvi.pop],
    [dvi.push, dvi.down(20), dvi.use(0), dvi.text('Second'), dvi.pop],
  ]);
}
export const sampleTex = String.raw`\documentclass{jsarticle}
\usepackage{amsmath,graphicx}
\newcommand{\vect}[1]{\boldsymbol{#1}}
\title{試験の報告書}\author{作者}
\begin{document}
\maketitle
\section{はじめに}\label{sec:a}
式 \eqref{eq:e} と図 \ref{fig:a} を見る。% 注釈は出ない
\begin{equation}\label{eq:e} \vect{F} = \frac{d}{dt}\left(m v\right) + \sqrt{\alpha^2+\beta} \end{equation}
\input{sub/part}
\begin{figure}\centering\includegraphics[width=0.4\linewidth]{fig}\caption{図の例}\label{fig:a}\end{figure}
\includegraphics{plan.pdf}
\begin{tabular}{|l|r|}\hline 項目 & 値 \\ \hline 高さ & 12.5 \\ \hline\end{tabular}
\begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}
\end{document}
`;
export const samplePart = '\\section{別のファイルの章}\n別のファイルの本文\\footnote{脚注の文}。\n';
export const sampleMml = '<?xml version="1.0"?>\n<!DOCTYPE math PUBLIC "-//W3C//DTD MathML 2.0//EN" "http://www.w3.org/Math/DTD/mathml2/mathml2.dtd">\n' +
  '<m:math xmlns:m="http://www.w3.org/1998/Math/MathML"><m:semantics><m:mrow><m:mi>x</m:mi><m:mo>=</m:mo><m:mfrac><m:mrow><m:mo>-</m:mo><m:mi>b</m:mi><m:mo>±</m:mo>' +
  '<m:msqrt><m:msup><m:mi>b</m:mi><m:mn>2</m:mn></m:msup><m:mo>-</m:mo><m:mn>4</m:mn><m:mi>a</m:mi><m:mi>c</m:mi></m:msqrt></m:mrow><m:mrow><m:mn>2</m:mn><m:mi>a</m:mi></m:mrow></m:mfrac></m:mrow>' +
  '<m:annotation encoding="TeX">ANNOT</m:annotation></m:semantics></m:math>';
