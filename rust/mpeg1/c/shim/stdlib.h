/* 【追加 0.1713】pl_mpeg のメモリーは PLM_MALLOC などで Rust の割り当てに回す (qd_malloc・qd_realloc・qd_free は src/lib.rs) */
#ifndef QD_SHIM_STDLIB_H
#define QD_SHIM_STDLIB_H
#include <stddef.h>
void *qd_malloc(size_t n);
void *qd_realloc(void *p, size_t n);
void qd_free(void *p);
static inline int abs(int v) { return v < 0 ? -v : v; }
#endif
