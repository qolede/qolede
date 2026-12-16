// @vitest-environment happy-dom
// 【追加 0.5241】誤り・安定のレビュー 11 巡目 2 回目 (102 回目) の直しを確かめる。
//   S1 DWG の AppInfo の版の字の形を見る正規表現が、「1.1.1…」のような長い字で字数の 3 乗の手間になり、8 つの字で 20 秒を超えて止まった。
//      256 字までだけ形を見る
//   S2 終わりの 0・空白を除く所 (/\0+$/ など) を手で除く trimEndChars に (途中の長い並びで字数の 2 乗)。JWW・DGN V8・DWG の字、.dbf の項目とメモ
//   S3 Markdown の縮小画像の見出しの正規表現 (/\s+(.*?)\s*#*\s*$/) が、途中に長い空白の並びがある見出しで字数の 3 乗になった
import { describe, expect, test } from 'vitest';
import { readDwgAppInfo } from '../../src/cad-engine/dwg-info';

describe('S1 DWG の AppInfo', () => {
  const le16 = (n: number) => [n & 255, n >> 8];
  const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  const t16 = (s: string) => { const b: number[] = []; for (const ch of s) b.push(...le16(ch.charCodeAt(0))); return [...le16(s.length), ...b]; };
  const chk = new Array(16).fill(0);
  test('4,096 字の「1.1.1…!」が 8 つあってもすぐ終わる', () => {
    const bad = ('1' + '.1'.repeat(3000)).slice(0, 4095) + '!';
    const u8 = new Uint8Array([...le32(3), ...t16('AppInfoDataList\0'), ...le32(8), ...Array.from({ length: 8 }, () => [...chk, ...t16(bad)]).flat()]);
    const t0 = performance.now();
    expect(readDwgAppInfo(u8, 21, null)).toEqual({});
    expect(performance.now() - t0).toBeLessThan(1000);
  });
  test('ふつうの版の字は今までどおり読む', () => {
    const u8 = new Uint8Array([...le32(3), ...t16('AppInfoDataList\0'), ...le32(2), ...chk, ...t16('AutoCAD 2018 (22.0.49.0.0)\0'), ...chk, ...t16('Autodesk DWG.\0')]);
    expect(readDwgAppInfo(u8, 21, null)).toEqual({ appVersion: 'AutoCAD 2018 (22.0.49.0.0)' });
  });
});

import { trimEndChars } from '../../src/common/text-clip';
import { Dbf } from '../../src/app/formats/geo/shapefile-view';
describe('S2 終わりの 0・空白を除く (trimEndChars)', () => {
  test('正規表現と同じ結果', () => {
    for (const s of ['', '\0', 'a\0\0', '\0a\0', 'ab', ' a \0 ', '\0\0\0'])
      for (const c of ['\0', '\0 ', '\0\x1a']) expect(trimEndChars(s, c)).toBe(s.replace(new RegExp('[' + c + ']+$'), ''));
  });
  test('途中に 0 が 20 万字並んでもすぐ終わる', () => {
    const s = 'a' + '\0'.repeat(200_000) + 'b\0\0';
    const t0 = performance.now();
    expect(trimEndChars(s, '\0').length).toBe(200_002);
    expect(performance.now() - t0).toBeLessThan(200);
  });
  test('.dbf の文字の項目 (VFP の長い項目) の途中の空白の並び', () => {
    // 項目 C、長さ 60,000 (VFP は小数の桁が長さの上の 8 ビット)。値は 'a' + 空白 59,998 + 'b' (ASCII ではない字を混ぜて TextDecoder の道を通す)
    const len = 60_000, headLen = 32 + 32 + 1, recLen = 1 + len;
    const u8 = new Uint8Array(headLen + recLen + 1);
    const dv = new DataView(u8.buffer);
    u8[0] = 0x30; dv.setUint32(4, 1, true); dv.setUint16(8, headLen, true); dv.setUint16(10, recLen, true);
    u8.set([0x4e, 0x41, 0x4d, 0x45], 32); u8[32 + 11] = 0x43; dv.setUint32(32 + 12, 1, true); u8[32 + 16] = len & 255; u8[32 + 17] = len >> 8;
    u8[headLen - 1] = 0x0d;
    u8.fill(0x20, headLen + 1, headLen + recLen);
    u8.set([0xe3, 0x81, 0x82], headLen + 1); u8[headLen + recLen - 1] = 0x62;
    const t0 = performance.now();
    const r = Dbf.toCsv(u8, 'utf-8');
    expect(performance.now() - t0).toBeLessThan(500);
    expect(r.csv.split('\r\n')[1].endsWith('b')).toBe(true);
  });
});

import { TextThumb } from '../../src/app/shell/thumbnails';
describe('S3 Markdown の縮小画像の見出し', () => {
  const old = (l: string) => { const m = l.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/); return m ? [m[1], m[2]] : null; };
  const now = (l: string) => { const m = /^ {0,3}(#{1,6})\s(.*)$/.exec(l); return m ? [m[1], TextThumb.headingText(m[2])] : null; };
  test('乱数の行で今までの正規表現と同じ', () => {
    let seed = 5241;
    const r = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
    const parts = ['#', '##', ' ', '  ', '\t', 'a', 'b c', '#a', '　', 'x#', '###', '\u00a0'];
    for (let i = 0; i < 20000; i++) {
      let l = r() < 0.2 ? ' '.repeat(Math.floor(r() * 5)) : '';
      const k = 1 + Math.floor(r() * 8);
      for (let j = 0; j < k; j++) l += parts[Math.floor(r() * parts.length)];
      expect(now(l), JSON.stringify(l)).toEqual(old(l));
    }
  });
  test('途中に空白が 5 万字並ぶ見出しもすぐ終わる', () => {
    const l = '# a' + ' '.repeat(50_000) + 'b ##';
    const t0 = performance.now();
    expect(now(l)![1]).toBe('a' + ' '.repeat(50_000) + 'b');
    expect(performance.now() - t0).toBeLessThan(100);
    const lines = TextThumb.mdLines('# 題' + ' '.repeat(20_000) + 'x\n本文');
    expect(lines[0].t).toBe('題' + ' '.repeat(20_000) + 'x');
  });
});
