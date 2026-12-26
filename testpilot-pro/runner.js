import { chromium } from 'playwright';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function step(page, s, base, dialogs) {
  const t = { timeout: 8000 };
  if (s.goto !== undefined) await page.goto(new URL(s.goto, base).href);
  else if (s.click) await page.click(s.click, t);
  else if (s.fill) await page.fill(s.fill, String(s.value ?? ''), t);
  else if (s.expectVisible) await page.locator(s.expectVisible).first().waitFor(t);
  else if (s.expectText) await page.getByText(s.expectText).first().waitFor(t);
  else if (s.expectDialog) {
    for (let i = 0; i < 40 && !dialogs.some(d => d.includes(s.expectDialog)); i++) await page.waitForTimeout(200);
    if (!dialogs.some(d => d.includes(s.expectDialog))) throw new Error(`Popup "${s.expectDialog}" not shown. Got: ${dialogs.join(' | ') || 'none'}`);
  } else if (s.wait) await page.waitForTimeout(Math.min(s.wait, 10000));
  else throw new Error('Unknown step: ' + JSON.stringify(s));
}

export async function run(url, tests) {
  const browser = await chromium.launch();
  const results = [];
  const deadline = Date.now() + 240000;

  async function test(name, fn, width = 1366, meta = {}) {
    const info = { module: meta.module || 'Page health', priority: meta.priority || 'Medium', expected: meta.expected || name, steps: (meta.steps || []).map((s, i) => `${i + 1}. ${JSON.stringify(s)}`).join('\n') || 'Automatic check', data: (meta.steps || []).filter(s => s.fill).map(s => [s.fill, String(s.value ?? '')]), source: meta.ai ? 'AI' : meta.steps ? 'Your file' : 'Built-in' };
    if (Date.now() > deadline) return results.push({ name, status: 'NOT RUN', note: 'Time limit reached', ...info });
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    const dialogs = [], errors = [];
    page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
    page.on('pageerror', e => errors.push(e.message));
    let status = 'PASS', note = '', shot = '';
    try {
      const res = await page.goto(url, { timeout: 30000 });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      note = (await fn(page, { res, dialogs, errors })) || '';
    } catch (e) {
      status = meta.ai ? 'NEEDS REVIEW' : 'FAIL';
      note = e.message.split('\n')[0];
    }
    try { shot = (await page.screenshot({ type: 'jpeg', quality: 45 })).toString('base64'); } catch {}
    await ctx.close();
    results.push({ name, status, note, shot, ...info });
  }

  const none = (list, label) => { if (list.length) throw new Error(`${list.length} ${label}: ${list.slice(0, 5).join(', ')}`); };
  try {
    await test('Page loads', async (p, { res }) => {
      if (!res || res.status() >= 400) throw new Error('HTTP ' + res?.status());
      return `HTTP ${res.status()}, title "${await p.title()}"`;
    });
    await test('No script errors', async (p, { errors }) => none(errors, 'errors'));
    await test('No broken images', async p => none(await p.$$eval('img', a => a.filter(i => i.complete && !i.naturalWidth).map(i => i.src)), 'broken images'));
    await test('Images have alt text', async p => none(await p.$$eval('img:not([alt])', a => a.map(i => i.src.split('/').pop())), 'images without alt'));
    await test('No broken links (first 25)', async p => {
      const links = await p.$$eval('a[href]', a => [...new Set(a.map(x => x.href.split('#')[0]).filter(h => h.startsWith(location.origin)))]);
      const bad = [];
      for (const l of links.slice(0, 25)) {
        const r = await p.request.get(l, { timeout: 8000 }).catch(() => null);
        if (!r || r.status() >= 400) bad.push(l);
      }
      none(bad, 'broken links');
      return `${Math.min(links.length, 25)} checked`;
    });
    await test('Mobile width has no sideways scroll', async p => {
      const extra = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (extra > 2) throw new Error(`Page is ${extra}px too wide`);
    }, 375);
    await test('Page has a title', async p => { const t = await p.title(); if (!t) throw new Error('Title is empty'); return t; });
    await test('Loads within 5 seconds (single sample)', async p => { const ms = await p.evaluate(() => Math.round(performance.getEntriesByType('navigation')[0].duration)); if (ms > 5000) throw new Error(ms + ' ms'); return ms + ' ms'; });
    await test('Served over HTTPS', async p => { if (!p.url().startsWith('https:') && !p.url().includes('127.0.0.1')) throw new Error('Not HTTPS'); });
    await test('Form fields have labels', async p => none(await p.$$eval('input:not([type=hidden]):not([type=submit]):not([type=button]),select,textarea', a => a.filter(e => !e.labels?.length && !e.getAttribute('aria-label')).map(e => e.name || e.id || e.type)), 'unlabelled fields'));
    await test('Keyboard Tab reaches a control', async p => { await p.keyboard.press('Tab'); const tag = await p.evaluate(() => document.activeElement.tagName); if (tag === 'BODY') throw new Error('Nothing received focus'); return tag; });
    await test('Tablet width has no sideways scroll', async p => { const x = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (x > 2) throw new Error(`Page is ${x}px too wide`); }, 768);
    for (const [i, tc] of tests.slice(0, 40).entries()) {
      await test(tc.name || `Test ${i + 1}`, async (p, { dialogs }) => {
        for (const [n, s] of (tc.steps || []).entries()) {
          try { await step(p, s, url, dialogs); }
          catch (e) { throw new Error(`Step ${n + 1}: ${e.message.split('\n')[0]}`); }
        }
        return dialogs.join(' | ');
      }, 1366, tc);
    }
  } finally { await browser.close(); }

  const count = s => results.filter(r => r.status === s).length;
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Test report</title>
<style>body{font:15px system-ui;margin:24px;color:#152238;background:#fff}td,th{border:1px solid #ccd;padding:8px;text-align:left;vertical-align:top}table{border-collapse:collapse;width:100%}.PASS{color:#146c43}.FAIL{color:#b42318}.NEEDS{color:#9a5b00}img{max-width:320px;width:100%}</style>
<h1>Test report</h1><p>${esc(url)}<br>${new Date().toISOString()}</p>
<h2>${count('PASS')} passed, ${count('FAIL')} failed, ${count('NEEDS REVIEW')} need review, ${count('NOT RUN')} not run</h2>
<table><tr><th>Test</th><th>Result</th><th>Details</th><th>Screenshot</th></tr>${results.map(r => `<tr><td>${esc(r.name)}</td><td class="${r.status}"><b>${r.status}</b></td><td>${esc(r.note)}</td><td>${r.shot ? `<img alt="screenshot" src="data:image/jpeg;base64,${r.shot}">` : ''}</td></tr>`).join('')}</table>`;
  return { results, html };
}
