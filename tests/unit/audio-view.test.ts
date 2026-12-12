// @vitest-environment happy-dom
// 【追加 0.740】音声の部品: 種類の見分け、読み込み・再生できないときの案内・後片付け、状態表示の長さ
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioView } from '../../src/app/formats/media/audio-view';
import { getFileCategory, Icons } from '../../src/app/delivery/file-kinds';

const unsupported = vi.hoisted(() => vi.fn());
vi.mock('../../src/app/shell/unsupported', () => ({ showUnsupported: unsupported, Reopen: { run: null, button: () => document.createElement('button') } }));   // 【変更 0.901】Reopen (読み直す) が増えた

const setup = () => {
  document.body.innerHTML = '<div id="view-audio"><div id="view-audio-name"></div><audio id="view-audio-player"></audio></div>';
  return {
    box: document.getElementById('view-audio') as HTMLElement,
    el: document.getElementById('view-audio-player') as HTMLAudioElement
  };
};

describe('音声', () => {
  afterEach(() => { vi.useRealTimers(); AudioView.dispose(); document.body.innerHTML = ''; unsupported.mockClear(); });

  it('拡張子から音声と見分ける', () => {
    for (const e of ['wav', 'wave', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'weba']) expect(getFileCategory(e)).toBe('audio');
    expect(Icons.kindOf('打合せ録音.MP3')).toBe('audio');
    expect(Icons.kindOf('現場.WAV')).toBe('audio');
    expect(Icons.html('audio')).toContain('qi-audio');
    expect(getFileCategory('mp4')).toBe('video');
  });

  it('読めたら長さを状態表示に出す', async () => {
    const { box, el } = setup();
    const file = { name: 'a.wav' } as any;
    Object.defineProperty(el, 'duration', { value: 62.4, configurable: true });
    const p = AudioView.load(file, 'blob:a', () => true);
    expect(box.style.display).toBe('flex');
    expect(document.getElementById('view-audio-name')?.textContent).toBe('a.wav');
    el.dispatchEvent(new Event('loadedmetadata'));
    await p;
    expect(AudioView.statusText(file)).toContain('1:02');
    expect(AudioView.statusText({ name: 'b.wav' } as any)).toBe('');
    // 【変更 0.952】見出しを読めた後も、エラーの見張りは次の音声・後片付けまで残す (動画の 0.786 と同じ)
    expect(AudioView.detach).not.toBeNull();
    el.dispatchEvent(new Event('error'));
    expect(unsupported).toHaveBeenCalledTimes(1);
    AudioView.dispose();
    expect(AudioView.detach).toBeNull();
  });

  it('再生できなければ案内を出す (20 秒の待ちの後でも)', async () => {
    vi.useFakeTimers();
    const { box, el } = setup();
    const p = AudioView.load({ name: 'x.wma.mp3' } as any, 'blob:x', () => true);
    vi.advanceTimersByTime(20000);
    await p;
    el.dispatchEvent(new Event('error'));
    expect(box.style.display).toBe('none');
    expect(unsupported).toHaveBeenCalledTimes(1);
    expect(String(unsupported.mock.calls[0][0])).toContain('WAVE (PCM・A-law・μ-law・IMA ADPCM・Microsoft ADPCM)・MP3');   // 【変更 0.3111】WAV は鳴る方式を挙げる
  });

  it('後片付けの後は前の音声の知らせを無視する', async () => {
    vi.useFakeTimers();
    const { el } = setup();
    const p = AudioView.load({ name: 'a.mp3' } as any, 'blob:a', () => true);
    vi.advanceTimersByTime(20000);
    await p;
    AudioView.dispose();
    expect(AudioView.detach).toBeNull();
    expect(el.getAttribute('src')).toBeNull();
    el.dispatchEvent(new Event('error'));
    expect(unsupported).not.toHaveBeenCalled();
  });

  it('再生の操作盤にフォーカスがあるときだけキーを持つ', () => {
    const { el, box } = setup();
    expect(AudioView.ownsKeys(el)).toBe(true);
    expect(AudioView.ownsKeys(box)).toBe(false);
    expect(AudioView.ownsKeys(null)).toBe(false);
  });
});
