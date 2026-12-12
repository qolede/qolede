// @vitest-environment happy-dom
// 【追加 0.3463】.doc・.xls を表示用ライブラリで開けず内蔵の読み取りで開いたときも知らせる (src/app/formats/office/office-view.ts の load)。
// 0.3462 までは知らせが null で、書式・図の一部が抜けても表示用ライブラリで開いたときと見分けられなかった。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす)
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfficeView } from '../../src/app/formats/office/office-view';
import { AppState } from '../../src/app/base/app-state';
import type { FileRec } from '../../src/app/base/file-rec';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'testEXCEL_95.xls'));
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe.skipIf(!has)('内蔵の読み取りに回ったときの知らせ', () => {
  const run = async (name: string, err: Error) => {
    const host = document.createElement('div'); host.id = 'view-office'; document.body.appendChild(host);
    const b = fs.readFileSync(path.join(FX, 'testEXCEL_95.xls'));
    const file = { name, size: b.length, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
    vi.spyOn(OfficeView, 'loadLib').mockRejectedValue(err);
    const core = vi.spyOn(OfficeView, 'openCore').mockResolvedValue(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await OfficeView.load({ name, file } as unknown as FileRec, AppState.previewToken);
    expect(core).toHaveBeenCalledTimes(1);
    return core.mock.calls[0][2];
  };
  it('ライブラリが断った .xls は、内蔵の読み取りで開くと知らせる (ライブラリの英語の断りは出さない)', async () => {
    const note = await run('a.xls', new Error('unsupported: BIFF5'));
    expect(note).toBe(OfficeView.LEGACY_CORE_NOTE);
    expect(note).toMatch(/内蔵の読み取り/);
    expect(note).not.toMatch(/BIFF5/);
  });
  it('大きさの上限・時間の知らせはこれまでどおり', async () => {
    const e = new Error('時間がかかるため'); e.name = 'LibTimeout';
    expect(await run('a.xls', e)).toMatch(/時間がかかる/);
  });
});
