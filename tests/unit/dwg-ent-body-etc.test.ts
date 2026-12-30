// dwg-ent-body.test.ts を、並べて走らせるために分けたもの。説明はそちらの先頭。
import { describe, expect, test } from 'vitest';
import { Dwg2000Parser } from '../../src/cad-engine/dwg/r2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';
import { DwgPos } from '../../src/cad-engine/dwg/kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { CadInsert, CadWipeout } from '../../src/cad-engine/common/model';
import { has, pick, N, rng, show, make, imageBits, underlayBits, meshBits, oleBits, arcTextBits, markerBits, attribBits, tblRun, vportObj, geoObj } from './dwg-ent-body-lib';

describe.skipIf(!has)('IMAGE・WIPEOUT・下敷きの並び (0.10761)', () => {
  for (const ver of [15, 21, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      const cases: [string, number, { u: Uint8Array; n: number }][] = [
        ['_entImageFrame', 1001, imageBits(ver, 1, 7)], ['_entImageFrame', 1001, imageBits(ver, 2, 5)], ['_entImageFrame', 1001, imageBits(ver, 2, 2)],
        ['_entImageFrame', 1002, imageBits(ver, 1, 2)], ['_entImageFrame', 1002, imageBits(ver, 2, 0)], ['_entUnderlay', 1007, underlayBits()], ['_entUnderlay', 1009, underlayBits()]];
      for (const [method, type, { u, n }] of cases) {
        const one = (P: any, Rd: any, end: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end);
          p._pend = null;
          let ent: unknown;
          try { ent = p[method]({ r, type, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, p._pend, r.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, method + ' ' + type + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
        }
      }
      expect(full).toBeGreaterThan(5);
    });
  }
});

describe.skipIf(!has)('MESH の並び (0.10762)', () => {
  test('版 24', async () => {
    const M = { ...(await import('./ref/dwg-ts/dwg-2010')) };
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    const Ref = pick(M, 24), Now = pick({ Dwg2010Parser }, 24);
    let full = 0;
    for (const withEdges of [true, false]) {
    const { u, n } = meshBits(withEdges);
    const one = (P: any, Rd: any, end: number) => {
      const p = make(P, 24, u);
      const r = new Rd(u, 0, end);
      let ent: unknown;
      try { ent = p._entMesh({ r, type: 1011, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
      return show([ent, r.position()]);
    };
    for (let end = 0; end <= n + 8; end++) {
      const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
      expect(b, '終わり ' + end).toBe(a);
      if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
    }
    }
    expect(full).toBeGreaterThan(1);
  });
});

describe.skipIf(!has)('OLE の枠の並び (0.10763)', () => {
  for (const ver of [14, 15]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser }, ver);
      let full = 0;
      for (const [type, method] of [[74, '_entOleFrame'], [43, '_entOleFrameR13']] as const) {
        for (const [size, rect] of [[200, true], [200, false], [100, true]] as const) {
          const { u, n } = oleBits(ver, size, rect);
          const one = (P: any, Rd: any, end: number) => {
            const p = make(P, ver, u);
            const r = new Rd(u, 0, end);
            r.preR2000 = ver <= 14;
            let ent: unknown;
            try { ent = p[method]({ r, type, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
            return show([ent, r.position()]);
          };
          for (let end = 0; end <= n + 8; end++) {
            const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
            expect(b, method + ' ' + size + ' ' + rect + ' 終わり ' + end).toBe(a);
            if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
          }
        }
      }
      expect(full).toBeGreaterThan(4);
    });
  }
});

describe.skipIf(!has)('円弧に沿う文字の並び (0.10801)', () => {
  for (const ver of [15, 18]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser }, ver);
      const { u, n } = arcTextBits(ver);
      let full = 0;
      const one = (P: any, Rd: any, end: number) => {
        const p = make(P, ver, u);
        const r = new Rd(u, 0, end);
        let ent: unknown;
        try { ent = p._entArcText({ r, type: 1014, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
        return show([ent, r.position()]);
      };
      for (let end = 0; end <= n + 8; end++) {
        const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
        expect(b, '終わり ' + end).toBe(a);
        if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
      }
      expect(full).toBeGreaterThan(1);
    });
  }
});

describe.skipIf(!has)('地理位置の印の並び (0.10802)', () => {
  for (const ver of [15, 18]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser }, ver);
      let full = 0;
      for (const framed of [true, false]) {
        const { u, n } = markerBits(ver, framed);
        const one = (P: any, Rd: any, end: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end);
          let ent: unknown;
          try { ent = p._entPositionMarker({ r, type: 1015, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, r.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, framed + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
        }
      }
      expect(full).toBeGreaterThan(3);
    });
  }
});

describe.skipIf(!has)('R2018 の複数行の属性の並び (0.10821)', () => {
  test('版 32', async () => {
    const M = { ...(await import('./ref/dwg-ts/dwg-2010')) };
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    const Ref = pick(M, 32), Now = pick({ Dwg2010Parser }, 32);
    let full = 0;
    for (const kind of ['ok', 'hidden', 'scale', 'cols'] as const) {
      const { u, n, sAt } = attribBits(kind);
      const one = (P: any, Rd: any, end: number) => {
        const p = make(P, 32, u);
        const r = new Rd(u, 0, end), sr = new Rd(u, 0, u.length * 8);
        sr.positionSet(sAt);
        let ent: unknown;
        try { ent = p._entText({ r, type: 2, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
        return show([ent, r.position(), sr.position()]);
      };
      for (let end = 0; end <= n + 8; end++) {
        const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
        expect(b, kind + ' 終わり ' + end).toBe(a);
        if (end >= n && !a.startsWith('"E:')) full++;
      }
      if (kind === 'ok') expect(one(Now, DwgPos, n + 8)).toContain('MULTI');
    }
    expect(full).toBeGreaterThan(8);
  });
});

describe.skipIf(!has)('表のオブジェクト (0.10892〜)', () => {
  const TABLES: [number, string, (p: any) => unknown][] = [
    [51, '画層', p => p.parseLayerObject(0x10n)],
    [57, '線種', p => [p.parseLineTypes(), p.resolveLineTypeName(0x10n)]],   // 【追加 0.10893】
    [53, '文字スタイル', p => [p.resolveTextStyle(0x10n), p._textFonts || null]],   // 【追加 0.10894】
    [69, '寸法スタイル', p => p._dimStyleSizes(0x10n)],   // 【追加 0.10895】
    [49, 'ブロックの見出しの名前', p => p.readBlockHeaderName(0x10n)],   // 【追加 0.10896】
    [73, '多重線スタイル', p => p._mlineStyle(0x10n)],   // 【追加 0.10896】
    [51, '画層の名前', p => p.resolveLayerName(0x10n)],   // 【追加 0.10897】
    [600, '色見本', p => p._dbColorRgb(0x10n)],   // 【追加 0.10897】型は図面ごとの番号 (classNames で DBCOLOR)
    [601, '下敷きの定義の名前', p => p._underlayDefName(0x10n)],   // 【追加 0.10898】
    [602, '画像の定義の名前', p => p._imageDefName(0x10n)],   // 【追加 0.10898】
    [603, '持ち主', p => p._ownerOf(0x10n)],   // 【追加 0.10899】
    [605, '描く順の表', p => {   // 【追加 0.10900】空間の名前を引いたハンドルと、並べ替えた後の図形の順を比べる
      const list: any[] = Array.from({ length: 40 }, (_, i) => ({ _props: { handle: (i * 7 % 40).toString(16) } }));
      let owner: unknown = null;
      p.sortHandles = [0x10n];
      p.readBlockHeaderName = (o: bigint) => { owner = o; return '*MODEL_SPACE'; };
      const changed = p.applySortents(list, {});
      return [changed, owner, list.map(e => e._props.handle).join(',')];
    }],
    [606, 'ブロックの切り抜き', p => {   // 【追加 0.10901】持ち主を引いたハンドルと、挿入に付いた境界を比べる
      const seen: bigint[] = [];
      p.xclipHandles = [0x10n];
      p._ownerOf = (x: bigint) => { seen.push(x); return x ? 0xABn : 0n; };
      const ins: any = Object.create(CadInsert.prototype);
      ins.properties = () => ({ handle: 'AB' });
      const n = p.applyXclips([ins], {});
      return [n, seen, ins.clip ?? null, ins.clipInv ?? null];
    }],
    [607, '地理位置', p => { p.geoHandle = 0x10n; return p.attachGeoData({})._geo ?? null; }],   // 【追加 0.10903】
    [608, '画層の表', p => { p.layerCtrl = 0x10n; return p.parseLayers(); }],   // 【追加 0.10904】
    [609, 'ブロックの表', p => {   // 【追加 0.10904】凍結した TypeScript は {hr, nEnt}、今は {nEnt, next} を返す。件数と並びを前から読む
      p.blockCtrl = 0x10n;
      const c = p._openBlockControl(), out: unknown[] = [c.nEnt];
      const next = c.next ? () => c.next() : () => DwgHelpers.resolveHandle(c.hr.readHandle(), 0x10n);
      try { for (let i = 0; i < Math.min(Math.max(c.nEnt, 0), 500) + 2; i++) out.push(next()); } catch (e) { out.push('E:' + (e as Error).message); }
      return out;
    }],
    [82, 'レイアウト', p => {   // 【追加 0.10905】用紙空間のブロックは、ハンドルが 3 で割り切れるものを「あり」とする
      class Keys extends Map<bigint, string> { get(k: bigint) { return k % 3n === 0n ? 'K' + k.toString(16) : undefined; } }
      p.layoutHandles = [0x10n];
      return [...p.parseLayoutInfos(new Keys([[0n, '']]))];
    }],
    [49, 'ブロックの見出し', p => p._readBlockHeader(0x10n, false)],   // 【追加 0.10906】
    [610, 'モデル空間の見出し', p => p._readBlockHeader(0x10n, true)],   // 【追加 0.10906】
    [49, 'R2000 までのブロックの見出し', p => (typeof p.readBlockHeader === 'function' ? p.readBlockHeader(0x10n) : 'なし')],   // 【追加 0.10921】Dwg2000Parser だけ
    [65, '保存時の画面', p => { p.vportHandles = [0x10n]; return p.activeView(); }],   // 【追加 0.10902】
    [604, 'WIPEOUT の枠', p => { const w = Object.create(CadWipeout.prototype); w.frame = null; p.wipeoutVarsHandle = 0x10n; p.applyWipeoutFrame([w], {}); return w.frame; }],   // 【追加 0.10899】
  ];
  for (const ver of [14, 15, 18, 21, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let same = 0, made = 0;
      for (const [type, what, call] of TABLES) {
        for (let seed = 1; seed <= 4; seed++) {
          const rnd = rng(ver * 977 + type * 13 + seed);
          const n = 512 << seed, data = new Uint8Array(n);
          // 種 2・3 は 0 が多い (拡張データ・反応の数が小さく、名前が短く、終わりまで読める)
          for (let i = 0; i < n; i++) data[i] = (seed === 2 || seed === 3) && (rnd() % 4) ? 0 : rnd() & 0xFF;
          for (let k = 0; k < N; k++) {
            const s = ver * 100003 + type * 7919 + seed * 131 + k;
            const a = tblRun(Ref, RefReader, ver, data, s, type, call), b = tblRun(Now, DwgPos, ver, data, s, type, call);
            expect(b, what + ' 種 ' + seed + ' ' + k).toBe(a);
            same++;
            if (a !== 'null' && !a.startsWith('"E:')) made++;
          }
        }
      }
      expect(same).toBe(TABLES.length * 4 * N);
      if (process.env.QD_SHOW_MADE) console.log("made", ver, made);
      expect(made).toBeGreaterThan(TABLES.length);
    });
  }
});

describe.skipIf(!has)('保存時の画面 (0.10902)', () => {
  for (const ver of [15, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const nm of ['*Active', 'Other']) {
        const { u, n, sAt, sEnd } = vportObj(ver, nm);
        const one = (P: any, Rd: any, end: number) => {
          const p = Object.create(P.prototype);
          Object.assign(p, { ver, objectsData: u, data: u, objectMap: new Map([[0x10n, 0]]), textDecoder: null, _prev: 0n, _next: 0n, vportHandles: [0x10n] });
          if (typeof p._kern === 'function') p._kern();
          const mk = (a: number, b: number) => { const r = new Rd(u, 0, b); r.positionSet(a); return r; };
          p.getObjectReaderAndType = () => ver >= 24
            ? { type: 65, reader: mk(0, end), stringReader: mk(sAt, sEnd), handleReader: null, dsAlreadyConsumed: true, selfHandleAndEedConsumed: true }
            : { type: 65, reader: mk(0, end), stringReader: null, handleReader: null, dsAlreadyConsumed: false, selfHandleAndEedConsumed: false, start: 0 };
          try { return show(p.activeView()); } catch (e) { return 'E:' + (e as Error).message; }
        };
        for (let end = n; end >= 0; end--) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, nm + ' ' + end).toBe(a);
          if (end === n && nm === '*Active') { expect(a).toContain('"width":"45.5"'); full++; }
        }
      }
      expect(full).toBe(1);
    });
  }
});

describe.skipIf(!has)('地理位置 (0.10903)', () => {
  for (const ver of [15, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const gv of [1, 2]) {
        const { u, n, sAt, sEnd } = geoObj(ver, gv);
        const one = (P: any, Rd: any, end: number) => {
          const p = Object.create(P.prototype);
          Object.assign(p, { ver, objectsData: u, data: u, objectMap: new Map([[0x10n, 0]]), textDecoder: null, _prev: 0n, _next: 0n, geoHandle: 0x10n });
          if (typeof p._kern === 'function') p._kern();
          const mk = (a: number, b: number) => { const r = new Rd(u, 0, b); r.positionSet(a); return r; };
          p.getObjectReaderAndType = () => ver >= 24
            ? { type: 600, reader: mk(0, end), stringReader: mk(sAt, sEnd), handleReader: null, dsAlreadyConsumed: true, selfHandleAndEedConsumed: true }
            : { type: 600, reader: mk(0, end), stringReader: null, handleReader: null, dsAlreadyConsumed: false, selfHandleAndEedConsumed: false, start: 0 };
          try { return show(p.attachGeoData({})._geo ?? null); } catch (e) { return 'E:' + (e as Error).message; }
        };
        for (let end = n; end >= 0; end--) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, gv + ' ' + end).toBe(a);
          if (end === n && a !== 'null') full++;
        }
      }
      expect(full).toBe(2);
    });
  }
});

// 【追加 0.10951】図形のハンドルの区画の続き (_hseq と _ownedHandles、rust/kernels の dwg_hseq)。乱数のバイト列の乱数の位置・終わりで、
// 凍結した TypeScript の hr.readHandle の並び (止まった所の文も) と同じかを比べる
describe.skipIf(!has)('図形の後ろのハンドル (0.10951)', () => {
  for (const ver of [15, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const { DwgHelpers: RefHelpers } = await import('./ref/dwg-ts/dwg-helpers');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2010Parser }, ver);
      const rnd = rng(11818 + ver), u = new Uint8Array(4096);
      for (let i = 0; i < u.length; i++) u[i] = rnd() & 0xFF;
      for (let i = 0; i < u.length; i += 1 + (rnd() % 7)) u[i] = rnd() % 3 === 0 ? 0x40 : u[i] & 0x4F;   // 短いハンドルを多めに
      const p = Object.create(Now.prototype), q = Object.create(Ref.prototype);
      Object.assign(p, { ver, objectsData: u }); Object.assign(q, { ver, objectsData: u });
      const sel = 0x1234n, err = (e: unknown) => 'E:' + (e as Error).constructor.name + ':' + (e as Error).message;
      let ok = 0, stop = 0, over = 0;
      for (let t = 0; t < 3000; t++) {
        const end = 8 + (rnd() % (u.length * 8 - 8)), pos = rnd() % end, n = rnd() % 7;
        // _hseq: n 個を前から
        const a: string[] = [], b: string[] = [];
        const r1 = new RefReader(u, 0, end); r1.positionSet(pos);
        for (let i = 0; i < n; i++) { try { a.push(String(RefHelpers.resolveHandle(r1.readHandle(), sel))); } catch (e) { a.push(err(e)); break; } }
        const r2 = new DwgPos(u, 0, end); r2.positionSet(pos);
        const hs = p._hseq(r2, n, sel);
        for (let i = 0; i < n; i++) { try { b.push(String(hs.next())); } catch (e) { b.push(err(e)); break; } }
        expect(b, `${pos} ${end} ${n}`).toEqual(a);
        if (a.some(x => x.startsWith('E:'))) stop++; else { ok++; expect(r2.position()).toBe(r1.position()); }
        // _ownedHandles: 数の確かめ (残りのバイト数まで) と読み
        const owned = ver >= 18 ? (rnd() % 5 === 0 ? -1 - (rnd() % 3) : rnd() % 40) : 2;
        // 4 回に 1 回は、残りがちょうど owned バイトになる終わり (数の確かめの境目)
        const e2 = t % 4 === 0 && owned > 0 && pos + owned * 8 <= u.length * 8 ? pos + owned * 8 : end;
        const s1 = new RefReader(u, 0, e2); s1.positionSet(pos);
        const s2 = new DwgPos(u, 0, e2); s2.positionSet(pos);
        let x: string, y: string;
        try { x = JSON.stringify(q._ownedHandles(s1, sel, owned)?.map(String) ?? null); } catch (e) { x = err(e); }
        try { y = JSON.stringify(p._ownedHandles(s2, sel, owned)?.map(String) ?? null); } catch (e) { y = err(e); }
        expect(y, `owned ${pos} ${e2} ${owned}`).toBe(x);
        if (x === '[]' && owned > 0) over++;
        if (!x.startsWith('E:')) expect(s2.position()).toBe(s1.position());
      }
      expect(ok).toBeGreaterThan(100); expect(stop).toBeGreaterThan(10);
      if (ver >= 18) expect(over).toBeGreaterThan(10);
    });
  }
});
