// 【追加 0.10771】rust/ffmpeg/c/glue.c を普通の実行ファイルで ASan にかける (run.sh)。音は 3 通り (省く・写す・PCM にして偽の符号化を戻す) を順に試す
#include <stdio.h>
#include <stdint.h>
#include <string.h>
static FILE *in_f;
int qd_read(double pos, uint8_t *p, int n) { fseeko(in_f, (off_t)pos, SEEK_SET); return (int)fread(p, 1, n, in_f); }
int qd_write(double pos, const uint8_t *p, int n) { (void)pos; volatile uint8_t s = 0; for (int i = 0; i < n; i++) s ^= p[i]; return n; }
int qd_rx_open(double, int); int qd_rx_start(int, int, const uint8_t *, int); int qd_rx_step(void); int qd_rx_audio(const uint8_t *, int, double, double);
int qd_rx_finish(void); void qd_rx_close(void); const char *qd_msg(void); float *qd_pcm_ptr(void); int qd_pcm_frames(void); double qd_pcm_time(void);
int main(int argc, char **argv) {
  static const uint8_t asc[2] = {0x11, 0x90}, pkt[8] = {0x21, 0, 0, 0, 0, 0, 0, 0};
  for (int i = 1; i < argc; i++) {
    for (int mode = 0; mode < 3; mode++) {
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
  }
  return 0;
}
