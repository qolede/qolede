// 【追加 0.3433】DXF の OSS との突き合わせ (dxf-oss-1212) の E8: 途中で切れた DXF を読めた所まで出す
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { CadLine, DxfReader, ParseWarn } from '../../src/cad-engine/index';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const line = (x: number) => `0\nLINE\n8\n0\n10\n${x}\n20\n0\n11\n${x}\n21\n10\n`;
const head = '0\nSECTION\n2\nENTITIES\n';
async function lines(src: string) {
  ParseWarn.reset();
  const doc: any = await DxfReader.parse(enc(src), 'a.dxf');
  return { n: doc.entities().filter((e: any) => e instanceof CadLine).length, cut: ParseWarn.truncated };
}
describe('E8 途中で切れた DXF', () => {
  test('ENTITIES の途中で終わる: 読めた線を出し、切れた最後の図形は入れない', async () => {
    expect(await lines(head + line(1) + line(2) + '0\nLINE\n8\n0\n10\n5\n')).toEqual({ n: 2, cut: true });
  });
  test('ENDSEC が無いまま EOF', async () => {
    expect(await lines(head + line(1) + line(2) + '0\nEOF\n')).toEqual({ n: 2, cut: true });
  });
  test('ENDSEC が無いまま次の節', async () => {
    expect(await lines(head + line(1) + '0\nSECTION\n2\nOBJECTS\n0\nENDSEC\n0\nEOF\n')).toEqual({ n: 1, cut: true });
  });
  test('きちんと閉じた DXF は知らせない', async () => {
    expect(await lines(head + line(1) + '0\nENDSEC\n0\nEOF\n')).toEqual({ n: 1, cut: false });
  });
  test('読み取り結果の一覧に知らせる', () => {
    expect(fs.readFileSync('src/app/shell/preview-strategies.ts', 'utf8')).toContain("pw.truncated) t.push('ファイルが途中で切れている");
  });
});
