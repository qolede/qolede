// @vitest-environment happy-dom
// 【追加 0.4842】RAR 書庫 (RAR 1.5〜4.x・RAR 5.0) の目次・取り出しと、RAR に圧縮した成果品を開く (common/rar・common/archive)。
// 書庫の見本は libarchive 3.8.11 の試験の書庫 (BSD-2-Clause) と、tests/fixtures/rar-make.mjs で作る無圧縮の RAR 4
import { describe, expect, it } from 'vitest';
import { archiveKind, archiveLabel, deliveryKind, listArchive, readDeliveryArchive } from '../../src/common/archive/archive';
import '../../src/common/wasm/rar-pack';
import { isRar } from '../../src/common/archive/rar';
import { zipRootName } from '../../src/common/delivery/zip-delivery';
import { zipSummary } from '../../src/app/delivery/zip-children';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildRar4 } from '../fixtures/rar-make.mjs';

const fromB64 = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
const fileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { lastModified: 1 });
const td = new TextDecoder();
const sjis = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'));
const contents = async (files: File[]) => new Map(await Promise.all(files.map(async f => [(f as any).customPath as string, td.decode(new Uint8Array(await f.arrayBuffer()))] as const)));

// libarchive の試験の書庫
const RAR4 = fromB64('UmFyIRoHAM+QcwAADQAAAAAAAACEUnQgkDIAFAAAABQAAAADQqLIvrd22j4UMAgApIEAAHRlc3QudHh0gAi3dto+t3baPnRlc3QgdGV4dCBkb2N1bWVudA0KnS90IJAyAAgAAAAIAAAAA3tEybbRTNg+FDAIAP+hAAB0ZXN0bGlua8AI0UzYPlBf2j50ZXN0LnR4dM3gdCCQOgAUAAAAFAAAAANCosi+Y3faPhQwEACkgQAAdGVzdGRpclx0ZXN0LnR4dMDMY3faPmN32j50ZXN0IHRleHQgZG9jdW1lbnQNCqHIdOCQMQAAAAAAAAAAAAMAAAAAY3faPhQwBwDtQQAAdGVzdGRpcsDMY3faPmR32j7m53TgkDYAAAAAAAAAAAADAAAAAJ2r1T4UMAwA7UEAAHRlc3RlbXB0eWRpcoDMnavVPsVd2j7EPXsAQAcA');                       // test.txt・testlink・testdir/test.txt・testdir/・testemptydir/
const RAR4_UNICODE = fromB64('UmFyIRoHAM+QcwAADQAAAAAAAACoKXQgkpQAAAAAAAAAAAACAAAAACJp4T4UMG8AIAAAAJVcgr6C5lyQVoK1gqKDdINIg4uDX1yQVotLg2WDTINYg2cgg2iDTIOFg4GDk4NnLnR4dACIaGhgMIgwXKqwZVcwRDDVMKipMOswwDBcqrBlj4nGMK0workwyDAgyTCqrTDlMOEw8zCAyDAudHgAdADwJjmE5Jh0IJKTAAUAAAAFAAAAAtydb0K2VHQ+FDBuACAAAACVXIK+guZcir+OmpK3gqKDdINAg0ODi5a8bG9uZy1maWxlbmFtZS1pbi2Kv46aLnR4dACIaGhgMIgwXKoib1dbd5VEMKrVMKEwpDDrMIANVGxvbgBnLWZpAGxlbmEAbWUtaQpuLSJvV1sALnR4dACwdnpoa2FuammULHTgklMAAAAAAAAAAAACAAAAACJp4T4UMC4AEAAAAJVcgr6C5lyQVoK1gqKDdINIg4uDXwCIaGhgMIgwXKqwZVcwRDDVMKipMOswwDAA8CY5hG14dOCSMwAAAAAAAAAAAAIAAAAAD2nhPhQwDgAQAAAAlVyCvoLmAIhoaGAwiDAA8OoJflkOdCCCSAA2AAAANgAAAAMlgvtdWFQLPxQwKADtoQAA6KGo44Gg44KIXOODleOCoeOCpOODqwCIaGhgMIgwXKrVMKEwpDDrMOa8ouWtl+mVt+OBhOODleOCoeOCpOODq+WQjWxvbmctZmlsZW5hbWUtaW4t5ryi5a2XLnR4dJtqdCCAQAAPAAAAEAAAAAMF0LYV3YRnQB0zIAC0gQAAYWJjZGVmZ2hpamtsbW5vcHFyc+ODhuOCueODiC50eHQAkP8Qf+S5/CeDMD0uHNLEPXsAQAcA');       // 表だよ/… (Unicode の名前)
const RAR5_UNICODE = fromB64('UmFyIRoHAQDz4YLrCwEFBwAGAQGAgIAAPP0yECgCAwuNAASNACDmxubrgAAADPCfkYvwn4yOLnR4dAoDAkaJeFby69kBSGVsbG8sIHdvcmxkISPZiwhIAgMcAAQNIAAAAACAAAAd4pK94pOQ4pOh4pOTIOKTgeKTmOKTneKTmi50eHQKAwJGiXhW8uvZARAFBAAM8J+Ri/CfjI4udHh0kNHOR2ECAxwABACgCAAAAACAAAA18J2SrvCdk47wnZOC8J2St/CdkZzwnZOB8J2SvvCdkrgg8J2Qv/Cdkr7wnZOD8J2TgC50eHQKAwIeXHqeBOzZARAFAgAM8J+Ri/CfjI4udHh0HXdWUQMFBAA=');      // 👋🌎.txt ほか
const RAR5_SOLID = fromB64('UmFyIRoHAQAJ78hvCwEFBwQGAQGAgIAA5TdjDCYCAwunAwSwCaSDAs1wynyAHQEIdGVzdC5iaW4KAxOLV6xb+BitHs01owEodlVWQfRgWNsMfHGMGDHxxiyyxjGWTGDBZZZZDHxsssmMYskJ8ZCSST4yEhJJJISfOSSSEISSQhCSSQkkhCEvfnvmvfNaSlc5nqnT7me2XOjL3N9v7m97810a5zfXrl+/zvlq1rVa6df3Oct+a8/ebrdvo3u5W9/4ZoAEABANSlwHzz9fn7/b6fP4/D3+72+z1en0efzeXyeLw9/vdzt9rs9jr9XqdLo8/nc3mcvlcnkcbicLg8Dfb3ebvdbncbfbbTZ7LYa/XazVanUafTaXSaLQ6DPZzN5nMV2Xy2VylVU1GTyOPx2MpqWko8XicRhsLhJ+enZybmpnAX+/Xy9Xm73a6XO5XG3222SCoUa+yogW3hbbde0swbc8IjZlzQJhCQzSUcGW0JJtLIxSrP0XCT1Vq/flrHkjIlJW4pW4FLyRYKTKilCp7qVbKlo7wWxli397LoX0vHLl9ZgpSZKgmiq5stXOFxZ0vBPE9nywNAVZQltcOXWoi/GKLB0ZZ2kLh0peumKYxpZqnLj5AvlkioagtbUl3aoparLP1hdOtKTriMzcbuknAgMLgQEEgCCkgwLGshN+wB0BCXRlc3QxLmJpbgoDE2dfrFsaWp4QRmJ+aABABADVGzBJC0+9ne/6RJBbxBbbr2oJg254RGzLmgTAEhmko4MtoSTaWRjG/BHxpLn6A2kojZlzQJfCQzSUcGW0JJtLIxjegj40lz1AbSURsy5oEvBIZpKODLaEk2lkYpTvhdljrlxu+Wuxb3V2EX64vXy4r3i4o3X/rjPwrqeSBCcCAwuYAASAIKSDAsuvZvHAHQEJdGVzdDIuYmluCgMTel+sWy1UcxdGCRVoAEAEANbPj+/xgYzU/lO+I/x/M/Bo7yzjJwIDC6kABIAgpIMC2SOxn8AdAQl0ZXN0My5iaW4KAxN+X6xb0D0AA0Y6JmgAQAQA4TPj+sIf382Nq2gcSCNYAcSCNYAcSCNYAb5TviP8fzPwGKwj+ScCAwuYAASAIKSDAtQ+xBDAHQEJdGVzdDQuYmluCgMTgV+sW6EmHRJFChVoAEAEAOCz4/ojAxmx/Kd8R/j+Z+Dn4U6XJwIDC64ABIAgpIMC8lXRucAdAQl0ZXN0NS5iaW4KAxNcZ6xbG9RFEEQ1K2gAQAQA4DPj+saf395GaEuH2oQzQIMPtQhmfP4fahDM8ew/4U74j/H8z8BtS83NJwIDC5gABIAgpIMC/0ikNsAdAQl0ZXN0Ni5iaW4KAxNfZ6xbO4/UF0UKFWgAQAQA37Pj+iMDGbH8p3xH+P5n4B13VlEDBQQA');          // ソリッド書庫
const RAR4_ENCRYPTED = fromB64('UmFyIRoHAM+QcwAADQAAAAAAAAAqY3QgkCoAEgAAABIAAAACVW5a7mRXdlgdMAUAIAAAAGEudHh0APD8TBtUaGlzIGlzIGZyb20gYS50eHRfjnQklDIAIAAAABIAAAAChRT6qWdXdlgdMwUAIAAAAGIudHh0vgIbmnkqilUAsHKgNMn59g0Qf6jR1nzr1KS2yNRrgooen66wDfjatsdECurku8d0IJAqABIAAAASAAAAAjU9mpRuV3ZYHTAFACAAAABjLnR4dACwPkgtVGhpcyBpcyBmcm9tIGMudHh07cp0JJQyACAAAAASAAAAAiXhuiZNZHZYHTMFACAAAABkLnR4dK/ifRPzpVNSAPD7YY92+D/JR2gbUC02jMB4ydOpRar2iQPcvhjgjGZX2wT16cQ9ewBABwA=');  // b.txt・d.txt だけ暗号化
const RAR4_ENC_HEADER = fromB64('UmFyIRoHAM6Zc4AADQAAAAAAAADjLqtkp1x2jIRHQgDLysyfF2eRlxtxdgRzM7EaQ58bHnY/jQkFSsCaKbOiKstQBMBOSByi1fLAk0uZr4k8cUynzjcrVOE1V6w+SLWCMjUAx+uKt3QJcE1M4y6rZKdcdoyqlt/wYnpuaKU6kwceLDrjja8yEJwG/PkSpHIUMXE+DS78M5CkOS0EgiRDqN6E9yW/KIE3XLBqo8MI4oMHjXmjgiM8EReLj4NdANFmTjWFp+Muq2SnXHaMqmfUrzaWd0hrFE2d9SLu+g==');   // 目次まで暗号化

describe('RAR の見分け', () => {
  it('拡張子と呼び名', () => {
    expect(archiveKind('x.rar')).toBe('rar');
    expect(archiveKind('X.RAR')).toBe('rar');
    expect(deliveryKind('R7_工事.rar')).toBe('rar');
    expect(archiveLabel('rar')).toBe('RAR');
    expect(zipRootName('R7_工事.rar')).toBe('R7_工事');
  });
  it('頭の印 (RAR 4・RAR 5)', () => {
    expect(isRar(RAR4)).toBe(true);
    expect(isRar(RAR5_UNICODE)).toBe(true);
    expect(isRar(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]))).toBe(false);
  });
});

describe('RAR の目次と取り出し', () => {
  it('RAR 4: 名前・大きさ・フォルダ、中身', async () => {
    const l = await listArchive(fileOf(RAR4, 'a.rar'), 'rar');
    expect(l.map(e => e.name)).toEqual(['test.txt', 'testlink', 'testdir/test.txt', 'testdir/', 'testemptydir/']);
    expect(l.map(e => e.uSize)).toEqual([20, 0, 20, 0, 0]);
    expect(l[3].dir).toBe(true);
    expect(td.decode(await l[0].data!())).toBe('test text document\r\n');
    expect(td.decode(await l[2].data!())).toBe('test text document\r\n');
  });
  it('RAR 4 の Unicode の名前', async () => {
    const l = await listArchive(fileOf(RAR4_UNICODE, 'u.rar'), 'rar');
    expect(l.map(e => e.name)).toContain('表だよ/漢字長いファイル名long-filename-in-漢字.txt');
    expect(l.filter(e => e.dir).map(e => e.name).sort()).toEqual(['表だよ/', '表だよ/新しいフォルダ/']);
  });
  it('RAR 5 の名前 (UTF-8) と中身', async () => {
    const l = await listArchive(fileOf(RAR5_UNICODE, 'u5.rar'), 'rar');
    expect(l[0].name).toBe('👋🌎.txt');
    expect((await l[0].data!()).length).toBe(13);
  });
  it('RAR 5 のソリッド書庫は 1 度の展開で全部取れる', async () => {
    const l = await listArchive(fileOf(RAR5_SOLID, 's.rar'), 'rar');
    expect(l.map(e => e.uSize)).toEqual([1200, 4096, 4096, 4096, 4096, 4096, 4096]);
    for (const e of l) expect((await e.data!()).length).toBe(e.uSize);
  });
  it('暗号化した中身は理由を付けて取り出さない', async () => {
    const l = await listArchive(fileOf(RAR4_ENCRYPTED, 'e.rar'), 'rar');
    expect(l.map(e => e.name)).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt']);
    expect(l[1].bad).toMatch(/暗号化/);
    expect(l[1].data).toBeUndefined();
    expect((await l[0].data!()).length).toBe(18);
  });
  it('目次まで暗号化したものは断る', async () => {
    await expect(listArchive(fileOf(RAR4_ENC_HEADER, 'h.rar'), 'rar')).rejects.toThrow(/暗号化/);
  });
  it('壊れた RAR は断る (止まらない)', async () => {
    const broken = RAR4.slice(0, 60);
    await expect(listArchive(fileOf(broken, 'b.rar'), 'rar')).rejects.toThrow(/RAR/);
    const l = await listArchive(fileOf(RAR4, 'again.rar'), 'rar');   // 次の書庫は普通に読める
    expect(l.length).toBe(5);
  });
});

describe('RAR に圧縮した成果品', () => {
  // 古い WinRAR で「工事」フォルダごと圧縮した形 (名前は Shift_JIS、区切りは \)
  const KOUJI = '\x8d\x48\x8e\x96';   // 「工事」の Shift_JIS
  const rar = buildRar4([
    { name: sjis(KOUJI), dir: true },
    { name: sjis(KOUJI + '\\PRODUCT\\INDEX_C.XML'), data: new TextEncoder().encode('<constdata/>') },
    { name: sjis(KOUJI + '\\PRODUCT\\DRAWINGF\\D1.P21'), data: new TextEncoder().encode('ISO-10303-21;') },
    { name: sjis(KOUJI + '\\chkres.pdf'), data: new TextEncoder().encode('%PDF-1.4') },
  ]);
  it('Shift_JIS の名前を読み、包みの 2 段を外して、書庫の名前を根にする', async () => {
    const r = await readDeliveryArchive(fileOf(rar, 'R7_成果品.rar'));
    expect(r.rootName).toBe('R7_成果品');
    const by = await contents(r.files);
    expect([...by.keys()].sort()).toEqual(['R7_成果品/DRAWINGF/D1.P21', 'R7_成果品/INDEX_C.XML', 'R7_成果品/chkres.pdf']);
    expect(by.get('R7_成果品/INDEX_C.XML')).toBe('<constdata/>');
    expect(r.notes).toEqual([]);
  });
  it('目次から「電子成果品として開き直す」を出せる', async () => {
    const l = await listArchive(fileOf(rar, 'y.rar'), 'rar');
    expect(l.map(e => e.name)).toContain('工事/PRODUCT/INDEX_C.XML');
    expect(zipSummary(l).delivery).toBe(true);
  });
  it('暗号化した中身は開けなかった理由を知らせる', async () => {
    const r = await readDeliveryArchive(fileOf(RAR4_ENCRYPTED, 'E.rar'));
    expect(r.files.map(f => (f as any).customPath).sort()).toEqual(['E/a.txt', 'E/c.txt']);
    expect(r.notes.join('')).toMatch(/暗号化/);
  });
});
