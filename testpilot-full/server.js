import express from 'express';
import multer from 'multer';
import AdmZip from 'adm-zip';
import fs from 'fs';
import os from 'os';
import path from 'path';
import dns from 'dns/promises';
import { run } from './runner.js';
import { generate } from './ai.js';
import { pack } from './report.js';

const PASS = process.env.APP_PASSWORD;
if (!PASS) { console.error('Set APP_PASSWORD'); process.exit(1); }
const app = express();
const up = multer({ limits: { fileSize: 25e6 } });
app.use((req, res, next) => {
  const got = Buffer.from((req.headers.authorization || '').split(' ')[1] || '', 'base64').toString();
  if (got.slice(got.indexOf(':') + 1) === PASS) return next();
  res.set('WWW-Authenticate', 'Basic realm="TestPilot"').status(401).send('Password required');
});
app.use(express.static('public'));

async function checkPublic(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Use an http or https address');
  const { address } = await dns.lookup(u.hostname);
  if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1|f[cd]|fe80)/.test(address))
    throw new Error('Private network addresses are not allowed');
}

let busy = false;
app.post('/run', up.fields([{ name: 'site' }, { name: 'tests' }]), async (req, res) => {
  if (busy) return res.status(429).send('A test is already running. Try again shortly.');
  busy = true;
  let dir, local;
  try {
    let url = (req.body.url || '').trim();
    const zip = req.files?.site?.[0];
    if (zip) {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
      new AdmZip(zip.buffer).extractAllTo(dir, true);
      const find = d => fs.existsSync(path.join(d, 'index.html')) ? d :
        fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'node_modules')
          .map(e => find(path.join(d, e.name))).find(Boolean);
      const root = find(dir);
      if (!root) throw new Error('No index.html in the ZIP. Upload a built static site.');
      local = express().use(express.static(root)).listen(0, '127.0.0.1');
      await new Promise(r => local.once('listening', r));
      url = `http://127.0.0.1:${local.address().port}/`;
    } else await checkPublic(url);
    const file = req.files?.tests?.[0];
    let tests = file ? JSON.parse(file.buffer.toString()) : [];
    if (!Array.isArray(tests)) throw new Error('The test file must be a JSON list');
    let aiError;
    if (req.body.ai) {
      try { tests = [...tests, ...await generate(url)]; }
      catch (e) { console.error('AI failed:', e.message); aiError = e.message; }
    }
    const { results, html } = await run(url, tests);
    if (aiError) results.push({ name: 'AI test writing', module: 'TestPilot tool', priority: 'Low', expected: 'AI returns test cases', steps: 'Automatic', source: 'Built-in', status: 'NOT RUN', note: aiError });
    res.type('zip').send(await pack(url, results, html));
  } catch (e) {
    res.status(400).send(e.message);
  } finally {
    local?.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    busy = false;
  }
});
app.listen(process.env.PORT || 3000, () => console.log('TestPilot running'));
