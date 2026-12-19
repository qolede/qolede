// 【追加 0.5361】105 回目のコード全体レビュー (誤り・安定 1/2、12 巡目) で直した所の試験。採否は docs/changes/5361.md
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadLine, EntityProperties, JwwReader, Point2D } from '../../src/cad-engine/index';
import { JwwReader as JwwRef } from './ref/jww-9851-ts';   // 【変更 0.9913】仕切りの見つけ方は部品 (jww_pages.rs) に移したので、決まりは控えで確かめる

const ROOT = path.resolve(__dirname, '../..');
describe('S1 JWW の用紙の仕切り線の見つけ方で、縦線の多いまとまりでも落ちない', () => {
  test('高さいっぱいの縦線 20 万本が 15 mm 以内に並ぶ (0.5341 までは RangeError で図面ごと開けなかった)', () => {
    const p = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
    const es = [new CadLine(new Point2D(-100, 0), new Point2D(-100, 300), p)];
    for (let i = 0; i < 200000; i++) es.push(new CadLine(new Point2D(i * 0.001, 0), new Point2D(i * 0.001, 300), p));
    es.push(new CadLine(new Point2D(500, 0), new Point2D(500, 300), p));
    expect(() => JwwRef.detectPageSeparators(es, 420)).not.toThrow();
  });
  test('普通の仕切り線は今までどおり', () => {
    const p = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
    const es = [0, 420, 840, 1260].map(x => new CadLine(new Point2D(x, 0), new Point2D(x, 297), p));
    const r: any = JwwRef.detectPageSeparators(es, 420);
    expect(r).not.toBeNull();
  });
});
describe('S2・S3 数の決まらない並びを引数に広げない', () => {
  test('同じ日の写真の一覧・Visio のグループの子', () => {
    const fo = fs.readFileSync(path.join(ROOT, 'src/app/shell/file-order.ts'), 'utf8');
    expect(fo).not.toMatch(/ids\.push\(\.\.\./);
    const vsd = fs.readFileSync(path.join(ROOT, 'src/office-core/visio/vsd.ts'), 'utf8');
    expect(vsd).not.toMatch(/st\.push\(\.\.\.x\.children\)/);
  });
});
