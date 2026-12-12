// 【追加 0.3541】組み立てた HTML の中のスクリプトが、JS の文字列や注釈の中の「</script」で途中で閉じていないかを見る
// (0.418 のレビューの S1)。HTML の読み方では、スクリプトの中身は最初の「</script」で終わる。JS の文字列の中に「</script」が
// あると (vite-plugin-singlefile は小文字の「</script>」しか逃がさない)、そこでスクリプトが閉じ、後ろの JS が HTML の文字として
// 画面に出て、版の HTML 全体が動かなくなる。閉じた所の直後が HTML (「<」で始まる・末尾) でなければ、途中で閉じたとみなす。
//   scriptCloseProblems(html) → [{ line, around }]   (問題が無ければ空)
export function scriptCloseProblems(html) {
  const out = [];
  const lower = html.toLowerCase();
  // スクリプトの外の <!-- --> は飛ばして、本物の <script> だけを見る (release.mjs の「<!--」の検査と同じ読み方)
  const re = /<!--|<script\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (m[0] === '<!--') { const e = html.indexOf('-->', m.index + 4); re.lastIndex = e < 0 ? html.length : e + 3; continue; }
    const start = m.index + m[0].length, end = lower.indexOf('</script', start);
    if (end < 0) { out.push({ line: html.slice(0, m.index).split('\n').length, around: 'スクリプトが閉じていない' }); break; }
    const gt = html.indexOf('>', end);
    re.lastIndex = gt < 0 ? html.length : gt + 1;
    if (gt < 0) break;
    let k = gt + 1;
    while (k < html.length && /\s/.test(html[k])) k++;
    if (k < html.length && html[k] !== '<') {
      out.push({ line: html.slice(0, end).split('\n').length, around: html.slice(Math.max(start, end - 40), Math.min(html.length, k + 40)).replace(/\s+/g, ' ') });
    }
  }
  return out;
}
