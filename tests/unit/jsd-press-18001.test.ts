// 【追加 0.18001】三四郎の貼り付けた物の控えの絵。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import { jsdPress } from '../../src/office-core/old/jsd-press';

const n4 = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const rec = (type: number, body: number[]) => [...n4(body.length + 8, type), ...body];
const press = (...records: number[][]) => {
  const all = records.flat(), head = new Array(128).fill(0);
  [...'JSSnapShot32'].forEach((c, i) => head[i] = c.charCodeAt(0));
  head.splice(60, 4, ...n4(all.length)); head.splice(72, 8, ...n4(2000, 1000));
  return new Uint8Array([...head, ...all]);
};
const text = (b: Uint8Array | null) => new TextDecoder().decode(b!);

test('道と塗りを SVG にする。線の太さ 0 は引かない', () => {
  const s = text(jsdPress(press(
    // 濃淡: 始点 (0,0)、終点 (0,1000)、区切り 2 組 (0% 赤、100% 青)
    rec(0x82, [...n4(128, 0x10), 255, 0, 0, 0, 0, 0, 255, 0, ...n4(3), ...new Array(24).fill(0), ...n4(0, 0, 0, 1000), ...new Array(40).fill(0), ...n4(2, 0), 255, 0, 0, 0, ...n4(100), 0, 0, 255, 0]),
    rec(0x70, [...n4(0, 0x11), 0, 0, 0, 0, ...n4(0)]),
    rec(0x4c, []), rec(0xd0, n4(0, 0)), rec(0xd7, n4(3, 24, 1, 2, 3, 4, 5, 6)), rec(0xd1, n4(0)), rec(0x4d, []),
    rec(0x65, n4(0x10)), rec(0x65, n4(0x11)))));
  expect(s).toContain('<path d="M0 0C1 2 3 4 5 6Z" fill="url(#g0)" fill-rule="evenodd"/></svg>');
  expect(s).toContain('gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="1000"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/>');
  expect(s).toContain('viewBox="0 0 2000 1000"');
});

test('画像の記録は BMP にする。大きさが合わないものは出さない', () => {
  const body = new Array(1108).fill(0);
  body.splice(40, 8, ...n4(2, 1)); body.splice(84, 4, 1, 2, 3, 0);
  const bmp = jsdPress(press(rec(0xc7, [...body, 0, 1, 0, 0])))!;
  expect([bmp[0], bmp[1], bmp.length, bmp[54], bmp[1079]]).toEqual([0x42, 0x4D, 1082, 1, 1]);
  expect(jsdPress(press(rec(0xc7, body)))).toBeNull();
  expect(jsdPress(new Uint8Array(200))).toBeNull();
});
