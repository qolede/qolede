/* 【追加 0.3461】wasm32 (標準ライブラリなし) で libmpeg2 を組むための最小の宣言。メモリーは Rust の割り当て (src/lib.rs の qd_malloc・qd_free) */
#ifndef QD_SHIM_STDLIB_H
#define QD_SHIM_STDLIB_H
#include <stddef.h>
void *qd_malloc(size_t n);
void qd_free(void *p);
static inline void *malloc(size_t n) { return qd_malloc(n); }
static inline void free(void *p) { qd_free(p); }
#endif
