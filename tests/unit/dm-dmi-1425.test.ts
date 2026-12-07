// @vitest-environment happy-dom
// 【追加 0.1425】I レコードの無い DM の系を、同じフォルダのインデックスファイル (.dmi) から決める
import { describe, expect, test, afterEach } from 'vitest';
import { dmiZone } from '../../src/cad-engine/index';
import type { DmMeta } from '../../src/cad-engine/index';
import { DmView } from '../../src/app/formats/geo/dm-view';
import { AppState } from '../../src/app/base/app-state';

const enc = (s: string) => new TextEncoder().encode(s);
const irec = (zone: string) => ('I ' + zone + '計画機関'.padEnd(30, ' ')).padEnd(84, ' ');
const dmi = (zone: string) => enc(irec(zone) + '\r\n' + ''.padEnd(84, ' ') + '\r\n');
const meta = (): DmMeta => ({ index: null, sheets: [], zone: null, zoneWhy: '', geodetic: -1, elems: [], counts: {}, layers: [], grids: 0, tins: 0, attrs: 0, bbox: null, lines: 0, encoding: 'shift_jis' });
const rec = (id: string, bytes: Uint8Array) => ({ id, name: id.split('/').pop()!, file: new File([bytes as BlobPart], id.split('/').pop()!) } as any);

const old = AppState.files;
afterEach(() => { AppState.files = old; });

describe('.dmi の座標系 (0.1425)', () => {
  test('最初の I レコードの 2〜3 桁目', () => {
    expect(dmiZone(dmi(' 9'))).toBe(9);
    expect(dmiZone(dmi('12'))).toBe(12);
    expect(dmiZone(dmi('20'))).toBeNull();
    expect(dmiZone(dmi('  '))).toBeNull();
    expect(dmiZone(enc('M 09LD123'.padEnd(84, ' ')))).toBeNull();
  });
  test('同じ名前の .dmi を先に使う', async () => {
    const dm = rec('a/b/x.dm', enc(''));
    AppState.files = [dm, rec('a/b/x.dmi', dmi(' 9')), rec('a/b/y.dmi', dmi(' 8'))];
    const m = meta();
    await DmView.zoneFromDmi(dm, m);
    expect(m.zone).toBe(9);
    expect(m.zoneWhy).toContain('x.dmi');
  });
  test('名前が違っても、フォルダの .dmi の系が 1 つにそろえば使う。そろわなければ使わない', async () => {
    const dm = rec('a/b/x.dm', enc(''));
    AppState.files = [dm, rec('a/b/p.DMI', dmi(' 7')), rec('a/b/q.dmi', dmi(' 7')), rec('a/c/r.dmi', dmi(' 3'))];
    const m = meta();
    await DmView.zoneFromDmi(dm, m);
    expect(m.zone).toBe(7);
    AppState.files = [dm, rec('a/b/p.dmi', dmi(' 7')), rec('a/b/q.dmi', dmi(' 6'))];
    const m2 = meta();
    await DmView.zoneFromDmi(dm, m2);
    expect(m2.zone).toBeNull();
  });
  test('DM の中に系があれば .dmi は見ない', async () => {
    const dm = rec('a/b/x.dm', enc(''));
    AppState.files = [dm, rec('a/b/x.dmi', dmi(' 9'))];
    const m = meta(); m.zone = 2; m.zoneWhy = 'インデックスレコードの座標系';
    await DmView.zoneFromDmi(dm, m);
    expect(m.zone).toBe(2);
  });
});
