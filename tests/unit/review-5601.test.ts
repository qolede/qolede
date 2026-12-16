// 【追加 0.5601】誤り・安定のレビュー 13 巡目の 9 回目 (125 回目)
//   S1 SIMA で終わり (D99・F99) の無いまま次の画地・路線が来ると、それまでの画地・路線を黙って捨てていた
import { describe, expect, test } from 'vitest';
import { ParseWarn, SimaReader } from '../../src/cad-engine/index';

const PTS = 'G00,01,,\nA00,\nA01,1,a,0,0,\nA01,2,b,0,10,\nA01,3,c,10,10,\nA01,4,d,10,0,\nA99,\n';

describe('S1 終わりの無い画地・路線', () => {
  test('D99 の無い画地の後ろの画地: 両方を読み、読み飛ばしに数える', () => {
    ParseWarn.reset();
    const t = SimaReader.read(PTS + 'D00,4,P1,1,\nB01,1,a,\nB01,2,b,\nB01,3,c,\nB01,4,d,\nD00,3,P2,1,\nB01,1,a,\nB01,2,b,\nB01,3,c,\nD99,\n');
    expect(t.parcels.map(p => [p.name, p.refs.length, p.area])).toEqual([['P1', 4, 100], ['P2', 3, 50]]);
    expect(ParseWarn.snapshot().count).toBe(1);
  });
  test('F99 の無い路線の後ろの画地: 路線を捨てない', () => {
    const t = SimaReader.read(PTS + 'F00,1,R1,\nB01,1,a,\nB01,2,b,\nD00,3,P2,1,\nB01,1,a,\nB01,2,b,\nB01,3,c,\nD99,\n');
    expect(t.routes.map(r => [r.name, r.refs])).toEqual([['R1', [0, 1]]]);
    expect(t.parcels.map(p => p.name)).toEqual(['P2']);
  });
  test('D99 の無い画地の後ろの路線: 画地を捨てない', () => {
    const t = SimaReader.read(PTS + 'D00,3,P1,1,\nB01,1,a,\nB01,2,b,\nB01,3,c,\nF00,1,R1,\nB01,3,c,\nB01,4,d,\nF99,\n');
    expect(t.parcels.map(p => [p.name, p.refs])).toEqual([['P1', [0, 1, 2]]]);
    expect(t.routes.map(r => [r.name, r.refs])).toEqual([['R1', [2, 3]]]);
  });
  test('閉じた画地・路線は今までどおり (読み飛ばしなし)', () => {
    ParseWarn.reset();
    const t = SimaReader.read(PTS + 'D00,3,P1,1,\nB01,1,a,\nB01,2,b,\nB01,3,c,\nD99,\nF00,1,R1,\nB01,1,a,\nB01,4,d,\nF99,\n');
    expect(t.parcels).toHaveLength(1);
    expect(t.routes).toHaveLength(1);
    expect(ParseWarn.snapshot().count).toBe(0);
  });
  test('ファイルの終わりで閉じていない画地は今までどおり使う', () => {
    const t = SimaReader.read(PTS + 'D00,3,P1,1,\nB01,1,a,\nB01,2,b,\nB01,3,c,\n');
    expect(t.parcels.map(p => p.name)).toEqual(['P1']);
  });
});
