// Confere no navegador que os cabeçalhos de segurança do vercel.json (CSP, frame-ancestors etc.) não quebram o site
// nem o CRM: serve o build (dist/) localmente com EXATAMENTE os cabeçalhos do vercel.json.
// Uso: npm run build && CHROMIUM_PATH=/caminho/do/chrome node tests/csp-headers.browser.mjs
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { chromium } from '@playwright/test';

const root = new URL('..', import.meta.url).pathname;
const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
const headers = Object.fromEntries(vercel.headers[0].headers.map(h => [h.key, h.value]));
// upgrade-insecure-requests transformaria o http://127.0.0.1 do teste em https; fora disso o CSP é o mesmo da produção.
headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(/;\s*upgrade-insecure-requests/, '');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'index.html'))) { console.error('Rode npm run build antes.'); process.exit(2); }
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = join(dist, path);
  if (!file.startsWith(dist) || !existsSync(file) || path.endsWith('/')) file = join(dist, 'index.html');
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(4190, '127.0.0.1');
const evil = createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<iframe id="f" src="http://127.0.0.1:4190/crm" width="800" height="600"></iframe>'); }).listen(4191, '127.0.0.1');

let fail = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
const ctx = await browser.newContext();
await ctx.route(u => !String(u).startsWith('http://127.0.0.1:'), r => r.request().url().includes('turnstile')
  ? r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.turnstile={render(){return "t"},reset(){},remove(){}};' })
  : r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
const violations = [];
for (const path of ['/', '/crm', '/crm/agenda', '/crm/hub']) {
  const page = await ctx.newPage();
  page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(path + ': ' + m.text().slice(0, 180)); });
  await page.goto('http://127.0.0.1:4190' + path); await page.waitForTimeout(900);
  ok((await page.evaluate(() => document.body.innerText.trim().length)) > 20, path + ' renderiza com a CSP de produção');
  await page.close();
}
ok(violations.length === 0, 'nenhuma violação de CSP' + (violations.length ? ': ' + [...new Set(violations)].slice(0, 5).join(' | ') : ''));
const p2 = await ctx.newPage();
await p2.goto('http://127.0.0.1:4191/'); await p2.waitForTimeout(1200);
const fr = p2.frames().find(f => f.url().startsWith('http://127.0.0.1:4190'));
const framedText = fr ? await fr.evaluate(() => document.body ? document.body.innerText : '').catch(() => '') : '';
ok(framedText.trim() === '', 'CRM não abre dentro de iframe de outro site (frame-ancestors/X-Frame-Options)');
await browser.close(); server.close(); evil.close();
console.log(fail ? `\n${fail} falha(s)` : '\nCABEÇALHOS DE SEGURANÇA OK');
process.exit(fail ? 1 : 0);
