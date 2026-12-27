import ExcelJS from 'exceljs';
import * as D from 'docx';
import AdmZip from 'adm-zip';
import { chromium } from 'playwright';

const NAVY = '1F3864', STS = ['PASS', 'FAIL', 'NEEDS REVIEW', 'NOT RUN'];
const COLOR = { PASS: 'C6EFCE', FAIL: 'FFC7CE', 'NEEDS REVIEW': 'FFEB9C', 'NOT RUN': 'E7E6E6' };
const id = (p, i) => `${p}-${String(i + 1).padStart(3, '0')}`;
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

export async function pack(url, results, html) {
  const R = results.map((r, i) => ({ ...r, id: id('TC', i), actual: r.note || 'As expected', sev: r.status === 'FAIL' ? (r.priority === 'High' ? 'High' : 'Medium') : '-' }));
  const bad = R.filter(r => r.status === 'FAIL' || r.status === 'NEEDS REVIEW');
  const count = s => R.filter(r => r.status === s).length;
  const done = R.length - count('NOT RUN');
  const rate = done ? Math.round(count('PASS') / done * 100) : 0;
  const mods = [...new Set(R.map(r => r.module))];
  const env = 'Headless Chromium, 1366 px desktop (375 px mobile check)';

  const wb = new ExcelJS.Workbook();
  const sheet = (name, head, widths, rows) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToHeight: 0, paperSize: 9 } });
    ws.addRows([head, ...rows]);
    widths.forEach((w, i) => ws.getColumn(i + 1).width = w);
    ws.eachRow((row, n) => row.eachCell(c => {
      c.alignment = { wrapText: true, vertical: 'top' };
      c.font = { name: 'Arial', size: 10, bold: n === 1, color: { argb: n === 1 ? 'FFFFFFFF' : 'FF000000' } };
      c.border = Object.fromEntries(['top', 'left', 'bottom', 'right'].map(k => [k, { style: 'thin', color: { argb: 'FFBFBFBF' } }]));
      const fill = n === 1 ? NAVY : COLOR[c.value];
      if (fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + fill } };
    }));
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: head.length } };
    return ws;
  };
  const n = R.length + 1;
  const dash = sheet('Dashboard', ['Metric', 'Value'], [30, 18], [
    ...STS.map(s => [s, { formula: `COUNTIF('Test Cases'!J2:J${n},"${s}")`, result: count(s) }]),
    ['Total', { formula: 'SUM(B2:B5)', result: R.length }],
    ['Pass % of executed', { formula: 'IFERROR(B2/(B6-B5),0)', result: rate / 100 }]]);
  dash.getCell('B7').numFmt = '0%';
  dash.addConditionalFormatting({ ref: 'B2:B5', rules: [{ type: 'dataBar', priority: 1, cfvo: [{ type: 'num', value: 0 }, { type: 'max' }], color: { argb: 'FF4472C4' } }] });
  sheet('Test Scenarios', ['Scenario ID', 'Module', 'Scenario', 'Test Case'], [14, 22, 60, 12], R.map((r, i) => [id('TS', i), r.module, 'Verify: ' + r.name, r.id]));
  sheet('Test Cases', ['ID', 'Module', 'Title', 'Priority', 'Preconditions', 'Steps', 'Expected Result', 'Actual Result', 'Source', 'Status'], [10, 18, 32, 9, 20, 46, 32, 40, 11, 16],
    R.map(r => [r.id, r.module, r.name, r.priority, 'Site reachable', r.steps, r.expected, r.actual, r.source, r.status]));
  sheet('Defects', ['Defect ID', 'Test Case', 'Title', 'Severity', 'Priority', 'Steps to Reproduce', 'Expected', 'Actual', 'Environment', 'Status'], [12, 10, 32, 10, 10, 44, 30, 40, 24, 18],
    bad.map((r, i) => [id('DEF', i), r.id, r.name, r.sev, r.priority, r.steps, r.expected, r.actual, env, r.status === 'FAIL' ? 'Open' : 'Confirm manually']));
  sheet('Traceability', ['Module', 'Test Cases', 'Total', 'Passed', 'Coverage status'], [24, 60, 10, 10, 20], mods.map(m => {
    const l = R.filter(r => r.module === m), ok = l.filter(r => r.status === 'PASS').length;
    return [m, l.map(r => r.id).join(', '), l.length, ok, ok === l.length ? 'All passed' : 'Attention needed'];
  }));
  sheet('Test Data', ['Test Case', 'Field', 'Value used'], [12, 34, 50], results.flatMap((r, i) => (r.data || []).map(d => [R[i].id, d[0], d[1]])));

  const p = (text, o = {}) => new D.Paragraph({ text: String(text), ...o });
  const h = text => p(text, { heading: D.HeadingLevel.HEADING_1 });
  const bl = list => list.map(t => p(t, { bullet: { level: 0 } }));
  const table = (head, rows, w) => new D.Table({ width: { size: 9000, type: D.WidthType.DXA }, columnWidths: w, rows: [head, ...rows].map((row, y) => new D.TableRow({ tableHeader: !y, children: row.map((v, x) => new D.TableCell({
    width: { size: w[x], type: D.WidthType.DXA }, margins: { left: 80, right: 80, top: 40, bottom: 40 },
    shading: y ? (COLOR[v] ? { fill: COLOR[v], type: D.ShadingType.CLEAR } : undefined) : { fill: NAVY, type: D.ShadingType.CLEAR },
    children: [new D.Paragraph({ children: [new D.TextRun({ text: String(v), size: 17, bold: !y, color: y ? '000000' : 'FFFFFF' })] })] })) })) });
  const doc = (title, sections) => D.Packer.toBuffer(new D.Document({
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } }, title: { run: { size: 56, bold: true, color: NAVY } }, heading1: { run: { size: 30, bold: true, color: NAVY }, paragraph: { spacing: { before: 280, after: 120 } } } } },
    sections: [{
      headers: { default: new D.Header({ children: [p(`${title} | Version 1.0`)] }) },
      footers: { default: new D.Footer({ children: [new D.Paragraph({ alignment: D.AlignmentType.CENTER, children: [new D.TextRun({ children: ['Page ', D.PageNumber.CURRENT] })] })] }) },
      children: [p(title, { heading: D.HeadingLevel.TITLE, spacing: { before: 3000 } }), p(url), p(new Date().toDateString()), p('Approved by: [Pending]'),
        p('Contents', { heading: D.HeadingLevel.HEADING_1, pageBreakBefore: true }), ...sections.map((s, i) => p(`${i + 1}. ${s[0]}`)), new D.Paragraph({ children: [new D.PageBreak()] }),
        ...sections.flatMap((s, i) => [h(`${i + 1}. ${s[0]}`), ...s[1]])] }] }));

  const plan = await doc('Master Test Plan', [
    ['Objective', [p('Verify that the website works correctly for its main page and user flows.')]],
    ['Scope', bl(mods)], ['Out of scope', bl(['Load and penetration testing', 'Database, back-end and payment verification'])],
    ['Strategy', bl(['Black-box automated testing', 'Positive, negative, UI and responsive checks', 'AI-written failures are confirmed by hand'])],
    ['Environment and tools', [p(env + '. Playwright.')]],
    ['Entry and exit criteria', bl(['Entry: site is reachable', 'Exit: no open High defects, review items confirmed'])],
    ['Roles', [table(['Role', 'Name'], [['QA Lead', ''], ['Tester', ''], ['Developer', '']], [4500, 4500])]],
    ['Risks and mitigation', bl(['Automation may pick a wrong element: confirm manually', 'Single browser: add manual cross-browser checks'])],
    ['Deliverables', bl(['Test plan, Excel workbook, summary report, screenshots'])]]);
  const shots = bad.filter(r => r.shot).flatMap(r => [p(`${r.id} ${r.name}: ${r.actual}`, { keepNext: true }), new D.Paragraph({ children: [new D.ImageRun({ type: 'jpg', data: Buffer.from(r.shot, 'base64'), transformation: { width: 560, height: 328 } })] })]);
  const summaryText = `${R.length} tests: ${STS.map(s => `${count(s)} ${s}`).join(', ')}. Pass rate of executed tests: ${rate}%.`;
  const summary = await doc('Test Summary Report', [
    ['Executive summary', [p(summaryText), p('Passing tests do not mean the website is defect-free.')]],
    ['Results', [table(['ID', 'Test', 'Status'], R.map(r => [r.id, r.name, r.status]), [1100, 6100, 1800])]],
    ['Defects and review items', bad.length ? [table(['ID', 'Test', 'Actual result', 'Status'], bad.map(r => [r.id, r.name, r.actual, r.status]), [1000, 2700, 3700, 1600])] : [p('None found by the tests that ran.')]],
    ['Screenshots of problems', shots.length ? shots : [p('No failed tests to show.')]],
    ['Recommendations', bl(['Fix open defects and rerun', 'Confirm review items by hand', 'Add tests for flows not covered here'])]]);

  const browser = await chromium.launch();
  let pdf;
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>body{font:11px Arial;color:#152238}h1,h2{color:#${NAVY}}table{width:100%;border-collapse:collapse}td,th{border:1px solid #bbb;padding:5px;text-align:left}th{background:#${NAVY};color:#fff}tr{break-inside:avoid}</style>
<h1>QA Summary Report</h1><p>${esc(url)}</p><h2>${esc(summaryText)}</h2>
${STS.map(s => `<div style="margin:4px 0">${s} (${count(s)})<div style="height:12px;width:${R.length ? count(s) / R.length * 100 : 0}%;background:#${COLOR[s]}"></div></div>`).join('')}
<h2>Results</h2><table><tr><th>ID</th><th>Test</th><th>Actual</th><th>Status</th></tr>${R.map(r => `<tr><td>${r.id}</td><td>${esc(r.name)}</td><td>${esc(r.actual)}</td><td style="background:#${COLOR[r.status]}">${r.status}</td></tr>`).join('')}</table>`);
    pdf = await page.pdf({ format: 'A4', printBackground: true, margin: { top: '15mm', bottom: '15mm', left: '12mm', right: '12mm' } });
  } finally { await browser.close(); }

  const zip = new AdmZip();
  zip.addFile('1_Master_Test_Plan.docx', plan);
  zip.addFile('2_QA_Workbook.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
  zip.addFile('3_Test_Summary_Report.docx', summary);
  zip.addFile('4_QA_Summary.pdf', pdf);
  zip.addFile('5_Screenshot_Report.html', Buffer.from(html));
  return zip.toBuffer();
}
