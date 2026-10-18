// 2 つのバイト列が同じか確かめて結果を出す。違えば最初に違う位置を出す。
export function compareFiles(orig, out) {
  if (Buffer.compare(orig, out) === 0) { console.log('同じ: ' + out.length + ' バイト'); return true; }
  let i = 0; while (i < orig.length && orig[i] === out[i]) i++;
  console.error('違う: ' + i + ' バイト目から (元 ' + orig.length + ' / 組み立て ' + out.length + ')');
  console.error('  元:       ' + JSON.stringify(orig.subarray(Math.max(0, i - 40), i + 80).toString('utf8')));
  console.error('  組み立て: ' + JSON.stringify(out.subarray(Math.max(0, i - 40), i + 80).toString('utf8')));
  return false;
}
