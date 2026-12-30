// 【追加 0.3405】Jw_cad の埋め込み文字 (ファイル名・保存日時・今日の日付・縮尺・メモ) を、設定でオンにしたときに置き換える
import { describe, expect, test } from 'vitest';
import { jwwEmbedText, jwwEra } from '../../src/cad-engine/jww/embed';
import { jwwHasEmbed } from './ref/jww-image-ts';   // 【変更 0.10021】見分けは部品 (jww_image.rs の has_embed)。決まりは凍結した前の TypeScript で確かめる
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadText } from '../../src/cad-engine/common/model';
import { ascii, buf, header, newClass, text, w } from './jww-make';

const allEntities = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const info = { path: '成果品/DRAWINGS/平面図.jww', saved: new Date(2004, 2, 25, 14, 30, 10), now: new Date(2026, 11, 12, 9, 5, 7), scale: 100, memo: '1 行目\r\n2 行目' };
const rep = (t: string, o: Partial<typeof info> = {}) => jwwEmbedText(t, { ...info, ...o });

describe('置き換え', () => {
  test('ファイル名', () => {
    expect(rep('%f')).toBe('平面図.jww');
    expect(rep('図面 &f')).toBe('図面 平面図');
    expect(rep('&F1')).toBe('DRAWINGS');
    expect(rep('&F2')).toBe('成果品');
    expect(rep('&F')).toBe('成果品\\DRAWINGS\\平面図.jww');
    expect(rep('%f4')).toBe('平面');   // 4 バイトまで
  });
  test('保存日時 (= は 1 桁の数の前に 0)', () => {
    expect(rep('=f')).toBe('2004/03/25');
    expect(rep('=F')).toBe('2004/03/25 14:30:10');
    expect(rep('=m')).toBe('03');
    expect(rep('=Y')).toBe('16');
    expect(rep('=ma')).toBe('MAR');
    expect(rep('=h')).toBe('02');
    expect(rep('=N')).toBe('後');
    expect(rep('=w')).toBe('木');
    expect(rep('=J')).toBe('平成16年3月25日');
    expect(rep('=f', { saved: null })).toBeNull();
  });
  test('今日の日時 (& は前に空白・% は前に 0・$ は後ろに空白)', () => {
    expect(rep('&m')).toBe(' 12'.slice(1));   // 2 桁はそのまま
    expect(rep('&d')).toBe('12');
    expect(rep('&H')).toBe(' 9');
    expect(rep('%H')).toBe('09');
    expect(rep('$H')).toBe('9 ');
    expect(rep('&J')).toBe('令和8年12月12日');
    expect(rep('&GEE')).toBe('令和8年');
    expect(rep('&wa')).toBe('SAT');
    expect(rep('_y')).toBe('26');
  });
  test('元号の境目と元年', () => {
    expect(jwwEra(new Date(2019, 3, 30))).toEqual({ name: '平成', year: 31 });
    expect(jwwEra(new Date(2019, 4, 1))).toEqual({ name: '令和', year: 1 });
    expect(rep('&E', { now: new Date(2019, 5, 1) })).toBe('元');
    expect(rep('&J', { now: new Date(2019, 5, 1) })).toBe('令和元年6月1日');
  });
  test('縮尺とメモ', () => {
    expect(rep('S=%SS')).toBe('S=1/100');
    expect(rep('%ss')).toBe('100');
    expect(rep('%SS', { scale: 0.1 })).toBe('10/1');
    expect(rep('%m1')).toBe('1 行目');
    expect(rep('%m2')).toBe('2 行目');
  });
  test('記号が無い・2 つ以上なら置き換えない', () => {
    expect(rep('平面図')).toBeNull();
    expect(rep('&y年&m月')).toBeNull();
    expect(jwwHasEmbed('平面図')).toBe(false);
    expect(jwwHasEmbed('S=%SS')).toBe(true);
  });
});

describe('読み取り', () => {
  test('埋め込み文字を含む文字に印 (レイヤグループの縮尺) を付ける。文字はそのまま', async () => {
    const one = async (t: string) => allEntities(await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii(t), { ex: 2.5 }), ...w(0)])))[0] as CadText;
    const a = await one('S=%SS'), b = await one('ABC');
    expect(a.txt).toBe('S=%SS');
    expect(typeof a.jwwEmbed).toBe('number');
    expect(a.jwwEmbed! > 0).toBe(true);
    expect(b.jwwEmbed).toBeUndefined();
  });
});

describe('描き方', () => {
  test('設定がオンのときだけ置き換えて描く', async () => {
    const { CadRenderer } = await import('../../src/app/formats/cad/cad-renderer');
    const { JwwEmbed } = await import('../../src/app/base/view-prefs');
    const t = allEntities(await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('%f'), { ex: 2.5 }), ...w(0)])))[0] as CadText;
    const paint = () => {
      const log: string[] = [];
      const ctx: any = new Proxy({}, { get: (o: any, k: string) => k in o ? o[k] : (k === 'measureText' ? () => ({ width: 10 }) : (...a: any[]) => { if (k === 'fillText') log.push(String(a[0])); }), set: (o: any, k: string, v: any) => { o[k] = v; return true; } });
      const r: any = Object.create(CadRenderer.prototype);
      r.ctx = ctx; r.view = { scale: 10 }; r.theme = 'white'; r.doc = null;
      r.fileData = { name: 'a.jww', file: { customPath: '図面/a.jww', lastModified: 0 } };
      r.toScreen = (x: number, y: number) => [x * 10, -y * 10];
      r._minFontPx = () => 1;
      r._paintText(t, 10);
      return log.join('');
    };
    const before = JwwEmbed.current;
    try {
      JwwEmbed.current = false;
      expect(paint()).toBe('%f');
      JwwEmbed.current = true;
      expect(paint()).toBe('a.jww');
      expect(t.txt).toBe('%f');   // 元の文字は変えない
    } finally { JwwEmbed.current = before; }
  });
});
