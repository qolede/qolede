// 【追加 0.3471】OOXML の文字列に入る _x000D_ のような逃がし表記 (ECMA-376 22.4.2.4 ST_Xstring) を戻す。
//   0.2480 までは office-core/prelude にだけあり、本文で探す・比べ合わせ (common/office-diff) は戻さずに `_x000D_` をそのまま出していた
//   (OOXML を OSS と比べた結果_20261212 の E3)。office-core/prelude はここを出し直す
export function unescapeX(s: string) {
  return s.indexOf('_x') < 0 ? s : s.replace(/_x([0-9A-Fa-f]{4})_/g, (_m: string, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** 【追加 0.3471】部品 base から見たつながりの Target を書庫の中の名前にする (../ と先頭の / を解く。%xx も戻す) */
export function resolvePart(base: string, target: string): string {
  const t = target.replace(/\\/g, '/').split('#')[0];
  const segs = t.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const x of t.replace(/^\/+/, '').split('/')) { if (x === '..') segs.pop(); else if (x && x !== '.') segs.push(x); }
  return segs.map(x => { try { return decodeURIComponent(x); } catch (e) { return x; } }).join('/');
}
