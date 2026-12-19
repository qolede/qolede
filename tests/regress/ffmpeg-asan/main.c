// 【追加 0.10771】rust/ffmpeg/c/glue.c を普通の実行ファイルで ASan にかける (run.sh)。音は 3 通り (省く・写す・PCM にして偽の符号化を戻す) を順に試す。
// 【追加 0.10772】4 通り目: ファイルの中身をそのまま MP4 の書き出し (qd_mux_*) の頭・区切り・時刻と、音の変換 (qd_swr_*) の標本に使う
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <stdlib.h>
static FILE *in_f;
int qd_read(double pos, uint8_t *p, int n) { fseeko(in_f, (off_t)pos, SEEK_SET); return (int)fread(p, 1, n, in_f); }
int qd_write(double pos, const uint8_t *p, int n) { (void)pos; volatile uint8_t s = 0; for (int i = 0; i < n; i++) s ^= p[i]; return n; }
int qd_rx_open(double, int); int qd_rx_start(int, int, const uint8_t *, int); int qd_rx_step(void); int qd_rx_audio(const uint8_t *, int, double, double);
int qd_rx_finish(void); void qd_rx_close(void); const char *qd_msg(void); float *qd_pcm_ptr(void); int qd_pcm_frames(void); double qd_pcm_time(void);
int qd_mux_open(void); void qd_mux_close(void); int qd_mux_stream(int, int, int, int, int, const uint8_t *, int, int, int); int qd_mux_start(void);
int qd_mux_packet(int, const uint8_t *, int, double, double, double, int); int qd_mux_finish(void);
int qd_swr_open(int, int, int, int); int qd_swr_run(const uint8_t *, int); void qd_swr_close(void);
/** ファイルの中身で書き出しと音の変換を試す。返すのは最後の結果 */
static int mux_swr(const uint8_t *b, int n) {
  if (n < 64) return 0;
  static const int rates[] = {8000, 11025, 22050, 44100, 48000, 96000, 1, 0};
  static const uint8_t asc[2] = {0x11, 0x90};
  int r = qd_mux_open(), st[3];
  // 頭は半分の見本で中身のまま (壊れた頭)、残りは正しい形 (区切りを書く所まで進める)
  int junk = b[0] & 1, codec = b[1] % 5;
  if (r >= 0) r = st[0] = qd_mux_stream(junk ? codec : 1, 16 + b[2] * 8, 16 + b[3] * 8, 48000, 2, b + 4, junk ? b[4] % 64 : 0, 1 + b[4] % 50, 1 + b[5] % 50);
  if (r >= 0) r = st[1] = qd_mux_stream(2, 0, 0, junk ? rates[b[6] % 8] : 48000, junk ? 1 + b[7] % 8 : 2, junk ? b + 8 : asc, junk ? b[8] % 8 : 2, 1, 1);
  if (r >= 0) r = st[2] = qd_mux_stream(junk ? 3 + b[9] % 2 : 4, 0, 0, 48000, 1 + b[10] % 2, b + 11, junk ? b[11] % 32 : 0, 1, 1);
  if (r >= 0) r = qd_mux_start();
  double t[3] = {0, 0, 0};
  for (int p = 12; r >= 0 && p + 4 < n;) {
    int len = 1 + ((b[p] << 8 | b[p + 1]) % 4096); if (p + 4 + len > n) len = n - p - 4;
    int k = b[p + 3] % 3;
    t[k] += junk ? (int)(b[p + 2] % 64) - 8 : b[p + 2] % 64;   // 壊れた見本では時刻が戻ることもある
    r = qd_mux_packet(st[k], b + p + 4, len, t[k] * 1000 + (b[p + 2] & 7) * 1000, t[k] * 1000, b[p + 3] * 10, b[p + 3] & 1);
    p += 4 + len;
  }
  if (r >= 0) r = qd_mux_finish();
  qd_mux_close();
  int r2 = qd_swr_open(b[12] & 1, 1 + b[13] % 8, rates[b[14] % 8], 1 + b[15] % 2);
  for (int p = 16; r2 >= 0 && p < n; p += 8192) {
    int frames = (n - p < 8192 ? n - p : 8192) / ((b[12] & 1 ? 4 : 2) * (1 + b[13] % 8));
    r2 = qd_swr_run(b + p, frames);
    if (r2 >= 0) { float *q = qd_pcm_ptr(); int m = qd_pcm_frames(); volatile float s = 0; for (int k = 0; k < m * (1 + b[15] % 2); k++) s += q[k]; }
  }
  if (r2 >= 0) r2 = qd_swr_run(NULL, 0);
  qd_swr_close();
  return r < 0 ? r : r2;
}
int main(int argc, char **argv) {
  static const uint8_t asc[2] = {0x11, 0x90}, pkt[8] = {0x21, 0, 0, 0, 0, 0, 0, 0};
  for (int i = 1; i < argc; i++) {
    for (int mode = getenv("QD_ASAN_MUX_ONLY") ? 3 : 0; mode < 3; mode++) {   // QD_ASAN_MUX_ONLY があれば 4 通り目だけ
      in_f = fopen(argv[i], "rb"); if (!in_f) continue;
      fseeko(in_f, 0, SEEK_END); double sz = (double)ftello(in_f);
      int r = qd_rx_open(sz, 1), steps = 0;
      if (r >= 0) r = qd_rx_start(mode, 0, asc, 2);
      while (r >= 0) {
        r = qd_rx_step();
        if (r == 1) { float *p = qd_pcm_ptr(); int n = qd_pcm_frames(); volatile float s = 0; for (int k = 0; k < n * 2; k++) s += p[k]; qd_rx_audio(pkt, 8, qd_pcm_time(), n * 1e6 / 48000); }
        if (r <= 0 || ++steps > 1000000) break;
      }
      if (r == 0) r = qd_rx_finish();
      printf("%s %d %d %s\n", argv[i], mode, r, r < 0 ? qd_msg() : "");
      qd_rx_close();
      fclose(in_f);
    }
    in_f = fopen(argv[i], "rb"); if (!in_f) continue;
    uint8_t *buf = malloc(4 << 20); int n = (int)fread(buf, 1, 4 << 20, in_f); fclose(in_f);
    int r = mux_swr(buf, n);
    printf("%s 3 %d %s\n", argv[i], r, r < 0 ? qd_msg() : "");
    free(buf);
  }
  return 0;
}
