// @vitest-environment happy-dom
// 【追加 0.693】0.653 のレビューの X22・X24・X38・X39 と、管理 XML の対象の照合 (既報 R7 に関わる経路)。管理 XML とフォルダの読み込み。
// delivery/folder-scan は読み込むときにページの #loading-status を引くので、先に作ってから読み込む。
import { beforeAll, describe, expect, test } from 'vitest';
import { detectEncodingAndReadText } from '../../src/app/delivery/file-kinds';
import type { ScanFile } from '../../src/app/base/file-rec';
import * as R from './ref/folder-scan-ts/pass1';   // 【変更 0.11071】1 回目のなめは rust/kernels の scan_meta.rs に移した。ここは 0.11344 までの控えで試す (突き合わせは wasm-kernels-scan)
import { pickXmlTargetHints } from './ref/folder-scan-ts/pick';   // 【追加 0.11311】

let F: typeof import('../../src/app/delivery/folder-scan');
beforeAll(async () => {
  const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
  F = await import('../../src/app/delivery/folder-scan');
});
const sf = (path: string, body = '') => Object.assign(new File([body], path.split('/').pop() as string), { customPath: path }) as unknown as ScanFile;

describe('X39 文字コードは XML 宣言の中の encoding だけから読む', () => {
  test('宣言の無い UTF-8 の管理ファイルの普通の属性 encoding="Shift_JIS" を文字コードにしない', async () => {
    const t = await detectEncodingAndReadText(new Blob([new TextEncoder().encode('<index encoding="Shift_JIS"><工事名称>日本の工事</工事名称></index>')]));
    expect(t).toContain('<工事名称>日本の工事</工事名称>');
  });
  test('宣言の encoding は今までどおり使う (Shift_JIS)', async () => {
    const sj = new Uint8Array([...new TextEncoder().encode('<?xml version="1.0" encoding="Shift_JIS"?><a>'), 0x93, 0xfa, 0x96, 0x7b, ...new TextEncoder().encode('</a>')]);
    expect(await detectEncodingAndReadText(new Blob([sj]))).toContain('<a>日本</a>');
  });
});

describe('X38 encoding を消すのは宣言の中だけ', () => {
  test('本文の encoding="…" の形は残す', () => {
    expect(R.stripXmlDeclEncoding('<?xml version="1.0" encoding="UTF-8"?><工事名称>本体 encoding="UTF-8" 更新</工事名称>'))
      .toBe('<?xml version="1.0"?><工事名称>本体 encoding="UTF-8" 更新</工事名称>');
    expect(R.stripXmlDeclEncoding("<?xml version='1.0' encoding='Shift_JIS' standalone='yes'?><a/>")).toBe("<?xml version='1.0' standalone='yes'?><a/>");
    expect(R.stripXmlDeclEncoding('<a encoding="x"/>')).toBe('<a encoding="x"/>');
  });
});

describe('X24 全体情報の元の管理 XML', () => {
  test('ルート直下の INDEX_*.XML を、並び順によらず選ぶ', () => {
    const other = sf('成果品/OTHER.XML'), index = sf('成果品/INDEX_C.XML');
    expect(F.pickIndexXml([other, index])).toBe(index);
    expect(F.pickIndexXml([index, other])).toBe(index);
  });
  test('ルート直下に無ければ浅い INDEX_*、それも無ければルート直下のほかの XML', () => {
    const deep = sf('成果品/A/B/INDEX_D.XML'), mid = sf('成果品/A/INDEX_C.XML'), other = sf('成果品/OTHER.XML');
    expect(F.pickIndexXml([deep, other, mid])).toBe(mid);
    expect(F.pickIndexXml([sf('成果品/PHOTO/PHOTO.XML'), other])).toBe(other);
    expect(F.pickIndexXml([sf('成果品/PHOTO/PHOTO.XML')])).toBeUndefined();
  });
});

describe('管理 XML の値がフォルダ付きなら、パスで照合する', () => {
  test('B/map.jpg は、並び順によらず B の map.jpg に付く', () => {
    const a = sf('成果品/PHOTO/A/map.jpg'), b = sf('成果品/PHOTO/B/map.jpg');
    expect(pickXmlTargetHints([a, b], '成果品/photo/', 'photo', null, undefined, 'b/map.jpg')).toBe(b);
    expect(pickXmlTargetHints([b, a], '成果品/photo/', 'photo', null, undefined, 'b/map.jpg')).toBe(b);
    expect(pickXmlTargetHints([a, b], '成果品/photo/', 'photo', null, undefined, 'a/map.jpg')).toBe(a);
  });
  test('名前だけのときは今までどおり', () => {
    const a = sf('成果品/PHOTO/PIC/p.jpg');
    expect(pickXmlTargetHints([a], '成果品/photo/', 'photo', null, undefined, 'p.jpg')).toBe(a);
  });
});

describe('X22 読めなかったファイルを数えて知らせる', () => {
  const handle = (entries: any[]) => ({ async *values() { for (const e of entries) yield e; } });
  const ok = (name: string) => ({ kind: 'file', name, getFile: async () => new File(['x'], name) });
  const ng = (name: string) => ({ kind: 'file', name, getFile: async () => { throw Object.assign(new Error('読めません'), { name: 'NotReadableError' }); } });
  test('一部が読めないとき、読めた分を返し、読めなかったパスと件数を持つ', async () => {
    F.ScanProgress.start();
    const files = await F.getFilesFromDirectoryHandle(handle([ok('ok.pdf'), ng('missing.pdf'), { kind: 'directory', name: 'sub', ...handle([ng('x.jpg')]) }]), 'root/');
    expect(files.map(f => f.customPath)).toEqual(['root/ok.pdf']);
    expect(F.ScanProgress.failed).toEqual(['root/missing.pdf', 'root/sub/x.jpg']);
    expect(F.ScanProgress.done()).toContain('読めないファイル 2 件を飛ばしました');
  });
  test('全部が読めないときは、空のフォルダと区別した文言にする', async () => {
    F.ScanProgress.start();
    const files = await F.getFilesFromDirectoryHandle(handle([ng('a.pdf')]), 'root/');
    expect(files).toEqual([]);
    expect(F.ScanProgress.emptyText()).toMatch(/1 件を読めませんでした \(root\/a\.pdf\)/);
    F.ScanProgress.start();
    expect(F.ScanProgress.emptyText()).toBe('フォルダ内にファイルが見つかりませんでした。');
  });
  test('ドラッグ & ドロップの読み込みも同じ', async () => {
    F.ScanProgress.start();
    const fileEnt = (name: string, okay: boolean) => ({ isFile: true, name, file: (res: any, rej: any) => okay ? res(new File(['x'], name)) : rej(new Error('NotReadable')) });
    let done = false;
    const dir = { createReader: () => ({ readEntries: (res: any) => { res(done ? [] : [fileEnt('a.pdf', true), fileEnt('b.pdf', false)]); done = true; } }) };
    const files = await F.readDropEntry(dir, 'root/');
    expect(files.map(f => f.customPath)).toEqual(['root/a.pdf']);
    expect(F.ScanProgress.failed).toEqual(['root/b.pdf']);
  });
});
