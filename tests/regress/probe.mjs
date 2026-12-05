// 組み立てた HTML を file:// で開き、モジュールの下調べ (window.__qdProbe) とエラーを見る
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
const b = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const p = await b.newPage(); const errs = [];
p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(pathToFileURL(path.resolve(process.argv[2])).href, { waitUntil: 'load' });
await p.waitForTimeout(1500);
console.log(JSON.stringify({ probe: await p.evaluate(() => window.__qdProbe), version: await p.evaluate(() => document.getElementById('app-version')?.textContent), errs }));
await b.close();
