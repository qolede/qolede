// V3 の下調べ用: TypeScript のモジュールが単一 HTML の中で動くか
const worker = new Worker(URL.createObjectURL(new Blob(['postMessage(21 * 2)'], { type: 'text/javascript' })));
worker.onmessage = (e: MessageEvent<number>) => { (window as any).__qdProbe = 'ok:' + e.data; };
