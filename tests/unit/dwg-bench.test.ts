// 【追加 DWG を Rust へ 段 0 (2026-12-19)】DWG の読み取りの速さと、TypeScript の DwgBitReader の読みの回数を測る (Rust に移していく段ごとに表を作る)。
//   QD_DWG_BENCH=フォルダー (; 区切り、下の階層も)   測る DWG (見本はリポジトリに入れない)。無ければ飛ばす
//   QD_DWG_BENCH_OUT=ファイル                       表 (TSV) を書く所 (無ければ標準エラーに出す)
// 速さは 2 回読んで温めた後の 5 回の中央値。【変更 0.11001】DwgBitReader は本体から外した (読みは全部 Rust) ので、TS の読みの回数の列はやめた。
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import { DwgReader } from '../../src/cad-engine/dwg/reader';

const list = (() => {
  const out: string[] = [];
  for (const dir of (process.env.QD_DWG_BENCH || '').split(';').filter(Boolean)) {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) if (/\.dwg$/i.test(f)) out.push(path.join(dir, f));
  }
  return out.sort();
})();

test.skipIf(!list.length)('DWG の速さ', async () => {
  const rows = ['ファイル\t大きさ (MB)\t読み込み (ms、中央値)'];
  for (const f of list) {
    const buf = fs.readFileSync(f);
    const ab = () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    for (let i = 0; i < 2; i++) await DwgReader.parse(ab(), f);
    const t: number[] = [];
    for (let i = 0; i < 5; i++) { const t0 = performance.now(); await DwgReader.parse(ab(), f); t.push(performance.now() - t0); }
    t.sort((a, b) => a - b);
    rows.push(`${path.basename(path.dirname(f))}/${path.basename(f)}\t${(buf.length / 1e6).toFixed(1)}\t${t[2].toFixed(0)}`);
  }
  const text = rows.join('\n') + '\n';
  if (process.env.QD_DWG_BENCH_OUT) fs.writeFileSync(process.env.QD_DWG_BENCH_OUT, text);
  else process.stderr.write(text);
}, 3600000);
