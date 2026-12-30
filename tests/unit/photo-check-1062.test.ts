// @vitest-environment happy-dom
// 【追加 0.1062】写真の確かめ (撮影年月日と Exif・工期・画素数・中身の同じ写真・写真区分)
import { describe, expect, test } from 'vitest';
import { jpegFacts, photoPlan, photoSpecFindings } from '../../src/common/delivery/photo-check';
import type { SpecPhoto } from '../../src/common/delivery/photo-check';

/** Exif (DateTimeOriginal) と SOF0 を持つ小さな JPEG の頭 */
function jpeg(date: string | null, w: number, h: number, le = true): Uint8Array {
  const parts: number[] = [0xFF, 0xD8];
  if (date !== null) {
    const t: number[] = [];
    const u16 = (v: number) => le ? [v & 255, v >> 8] : [v >> 8, v & 255];
    const u32 = (v: number) => le ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24] : [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
    t.push(...(le ? [0x49, 0x49] : [0x4D, 0x4D]), ...u16(42), ...u32(8));
    // IFD0 (8): 1 項目 ExifIFD → 26
    t.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(26), ...u32(0));
    // Exif IFD (26): 1 項目 DateTimeOriginal (ASCII 20) → 44
    t.push(...u16(1), ...u16(0x9003), ...u16(2), ...u32(20), ...u32(44), ...u32(0));
    for (const c of (date + '\0').padEnd(20, '\0')) t.push(c.charCodeAt(0));
    const seg = [0x45, 0x78, 0x69, 0x66, 0, 0, ...t];
    parts.push(0xFF, 0xE1, (seg.length + 2) >> 8, (seg.length + 2) & 255, ...seg);
  }
  parts.push(0xFF, 0xC0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  parts.push(0xFF, 0xDA, 0, 2);
  return new Uint8Array(parts);
}

describe('B2 jpegFacts', () => {
  test('Exif の撮影日と画素数 (II・MM)', () => {
    expect(jpegFacts(jpeg('2026:04:01 10:00:00', 1280, 960))).toEqual({ exifDate: '2026-04-01', w: 1280, h: 960 });
    expect(jpegFacts(jpeg('2025:12:31 23:59:59', 2048, 1536, false))).toEqual({ exifDate: '2025-12-31', w: 2048, h: 1536 });
  });
  test('Exif が無い・日付が空', () => {
    expect(jpegFacts(jpeg(null, 640, 480))).toEqual({ exifDate: null, w: 640, h: 480 });
    expect(jpegFacts(jpeg('0000:00:00 00:00:00', 640, 480))!.exifDate).toBeNull();
    expect(jpegFacts(new Uint8Array([0x89, 0x50, 0x4E, 0x47]))).toBeNull();
  });
  test('頭が足りなければ more', () => {
    const u = jpeg('2026:04:01 10:00:00', 1280, 960);
    expect(jpegFacts(u.subarray(0, 30))!.more).toBe(true);
  });
});

const INDEX = '<?xml version="1.0" encoding="Shift_JIS"?><constdata><基礎情報></基礎情報><工事件名等><工期開始日>2026-04-01</工期開始日><工期終了日>2026-09-30</工期終了日></工事件名等></constdata>';
const PHOTO = '<?xml version="1.0" encoding="Shift_JIS"?><photodata>' +
  ['P0000001.JPG|着手前及び完成写真|2026-03-20', 'P0000002.JPG|施工状況写真|2026-05-01', 'P0000003.JPG|施工状況写真|2026-10-02', 'P0000004.JPG|段階確認写真|2026-06-01']
    .map(s => { const [f, d, y] = s.split('|'); return '<写真情報><写真ファイル情報><写真ファイル名>' + f + '</写真ファイル名></写真ファイル情報><撮影工種区分><写真区分>' + d + '</写真区分></撮影工種区分><撮影情報><撮影年月日>' + y + '</撮影年月日></撮影情報></写真情報>'; }).join('') + '</photodata>';

describe('B2 photoPlan・photoSpecFindings', () => {
  const files = ['A/INDEX_C.XML', 'A/PHOTO/PHOTO.XML', 'A/PHOTO/PIC/P0000001.JPG', 'A/PHOTO/PIC/p0000002.jpg', 'A/PHOTO/PIC/P0000003.JPG', 'A/PHOTO/PIC/P0000004.JPG'];
  const xmls = [{ path: 'A/INDEX_C.XML', text: INDEX, encoding: 'Shift_JIS' }, { path: 'A/PHOTO/PHOTO.XML', text: PHOTO, encoding: 'Shift_JIS' }];
  test('写真の並び (大文字・小文字の違うファイル名も見つける) と工期', () => {
    const plan = photoPlan(files, xmls);
    expect(plan.map(p => [p.path, p.date, p.division, p.start, p.end, p.construction])).toEqual([
      ['A/PHOTO/PIC/P0000001.JPG', '2026-03-20', '着手前及び完成写真', '2026-04-01', '2026-09-30', true],
      ['A/PHOTO/PIC/p0000002.jpg', '2026-05-01', '施工状況写真', '2026-04-01', '2026-09-30', true],
      ['A/PHOTO/PIC/P0000003.JPG', '2026-10-02', '施工状況写真', '2026-04-01', '2026-09-30', true],
      ['A/PHOTO/PIC/P0000004.JPG', '2026-06-01', '段階確認写真', '2026-04-01', '2026-09-30', true]]);
  });
  test('指摘: 日の食い違い・工期の外・Exif なし・画素数・中身の重なり・写真区分', () => {
    const plan = photoPlan(files, xmls);
    const set = (i: number, o: Partial<SpecPhoto>) => Object.assign(plan[i], o);
    set(0, { exifDate: '2026-03-20', w: 1280, h: 960, hash: 'aa' });   // 着手前は工期の前でもよい
    set(1, { exifDate: '2026-05-02', w: 4000, h: 3000, hash: 'aa' });   // 日が違う・画素数が多い・1 と同じ中身
    set(2, { exifDate: null, w: 2048, h: 1536 });                       // 工期の後・Exif なし (2048×1536 は外れでない)
    set(3, { exifDate: '2026-06-01', w: 640, h: 480 });                 // 画素数が少ない・区分が無い
    const f = photoSpecFindings(plan).map(x => x.level + ' ' + x.path + ' ' + x.msg);
    expect(f).toEqual([
      'warn A/PHOTO/PIC/p0000002.jpg PHOTO.XML の撮影年月日と、写真の撮影日時 (Exif) の日が違います (撮影年月日 2026-05-01・Exif 2026-05-02)',
      'warn A/PHOTO/PIC/P0000003.JPG 撮影年月日が工期の終わりより後です (2026-10-02。工期の終わり 2026-09-30)',
      'info A/PHOTO/PIC/ Exif の撮影日時が無い写真が 1 枚あります (P0000003.JPG)。撮影年月日を写真と照らし合わせられません',
      'warn A/PHOTO/PIC/ 画素数が目安 (100万〜300万画素程度) を外れる写真が 2 枚あります (p0000002.jpg 4000×3000 = 1200万画素・P0000004.JPG 640×480 = 31万画素)',
      'warn A/PHOTO/PHOTO.XML <写真区分> が写真管理基準の区分にありません (「段階確認写真」 1 枚)',
      'warn A/PHOTO/PIC/P0000001.JPG 中身が同じ写真があります (p0000002.jpg)',
      'warn A/PHOTO/PIC/p0000002.jpg 中身が同じ写真があります (P0000001.JPG)']);
  });
  test('着手前及び完成写真でなければ、工期の前は注意', () => {
    const plan = photoPlan(files, xmls);
    plan[0].division = '施工状況写真';
    expect(photoSpecFindings(plan).map(x => x.msg)).toContain('撮影年月日が工期の始まりより前です (2026-03-20。工期の始まり 2026-04-01)');
  });
  test('業務 (INDEX_D) は履行期間で見て、写真区分は見ない', () => {
    const d = '<?xml version="1.0"?><gyoumudata><業務件名等><履行期間-着手>2026-04-01</履行期間-着手><履行期間-完了>2026-06-30</履行期間-完了></業務件名等></gyoumudata>';
    const plan = photoPlan(['B/INDEX_D.XML', 'B/PHOTO/PIC/P0000004.JPG'], [{ path: 'B/INDEX_D.XML', text: d, encoding: null }, { path: 'B/PHOTO/PHOTO.XML', text: PHOTO, encoding: null }]);
    expect(plan.filter(p => p.path).length).toBe(1);
    expect(photoSpecFindings(plan).map(x => x.msg)).toEqual([]);
  });
});
