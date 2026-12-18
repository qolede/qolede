// 【追加 0.9561】速さ 17 巡目の 8 回目の試験。CSV の表の行は、シートを開くとき (load) に区切って作る (画面へ手を離しながら)。
//   中身は前と同じで、2 回開いても同じ表を返し、手を離している間に別の頼みが来ても壊れない
import { describe, expect, test, vi } from 'vitest';
import { textTable } from '../../src/office-core/office-open';

type Sheet = { rows: Map<number, { ht: number | null; cells: Map<number, { v: string; s: number }> }>; cols: { min: number; width: number }[] };
const open = (text: string) => textTable(text, { name: 't' }) as unknown as { rowCount: number; sheets: { load(): Promise<Sheet> }[] };

describe('CSV の表を区切って作る (0.9561)', () => {
  test('5 万行を、時間で区切っても 1 回で作ったときと同じ中身', async () => {
    const lines = ['id,name,v,"memo"'];
    for (let i = 0; i < 50000; i++) lines.push(i + ',名前' + (i % 97) + ',' + (i * 1.5) + ',"a\nb' + (i % 3 ? '' : '\r\nc') + '"');
    const text = lines.join('\n');
    // 1 回で作る (時計を止める) と、毎回手を離す (時計を大きく進める) を比べる
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(0);
    const a = await open(text).sheets[0].load();
    let t = 0;
    now.mockImplementation(() => (t += 1000));
    const d = open(text);
    expect(d.rowCount).toBe(50001);
    const p1 = d.sheets[0].load(), p2 = d.sheets[0].load();
    expect(p2).toBe(p1);
    const b = await p1;
    now.mockRestore();
    expect(b.rows.size).toBe(50001);
    const flat = (s: Sheet) => [...s.rows].map(([i, r]) => [i, r.ht, [...r.cells].map(([c, v]) => [c, v.v, v.s])]);
    expect(flat(b)).toEqual(flat(a));
    expect(b.cols).toEqual(a.cols);
    expect(b.rows.get(2)!.ht).toBe(3 * 13.5);
    expect(b.rows.get(3)!.ht).toBe(2 * 13.5);
    expect(b.rows.get(2)!.cells.get(3)!.s).toBe(1);
  });
});
