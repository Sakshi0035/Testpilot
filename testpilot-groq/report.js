import ExcelJS from 'exceljs';
import { Document, Packer, Paragraph, Table, TableRow, TableCell, WidthType } from 'docx';
import AdmZip from 'adm-zip';

export async function pack(url, results, html) {
  const wb = new ExcelJS.Workbook();
  const sheet = (name, cols, rows) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols.map(([header, width]) => ({ header, width }));
    ws.addRows(rows);
    ws.eachRow((row, n) => row.eachCell(c => {
      c.alignment = { wrapText: true, vertical: 'top' };
      if (n === 1) { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } }; }
    }));
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    return ws;
  };
  const summary = sheet('Summary', [['Status', 24], ['Count', 12]], []);
  const statuses = ['PASS', 'FAIL', 'NEEDS REVIEW', 'NOT RUN'];
  statuses.forEach((s, i) => summary.addRow([s, { formula: `COUNTIF('Test Cases'!H:H,A${i + 2})`, result: results.filter(r => r.status === s).length }]));
  summary.addRow(['Total', { formula: 'SUM(B2:B5)', result: results.length }]);
  const id = i => 'TC-' + String(i + 1).padStart(3, '0');
  sheet('Test Cases', [['ID', 10], ['Module', 18], ['Title', 34], ['Priority', 10], ['Steps', 50], ['Expected', 34], ['Actual', 44], ['Status', 16], ['Source', 12]],
    results.map((r, i) => [id(i), r.module, r.name, r.priority, r.steps, r.expected, r.note || 'As expected', r.status, r.source]));
  sheet('Defects', [['Test ID', 10], ['Title', 34], ['Steps', 50], ['Expected', 34], ['Actual', 44], ['Status', 24]],
    results.flatMap((r, i) => ['FAIL', 'NEEDS REVIEW'].includes(r.status) ? [[id(i), r.name, r.steps, r.expected, r.note, r.status === 'FAIL' ? 'Open' : 'Confirm manually']] : []));

  const h = (text, heading = 'Heading1') => new Paragraph({ text, heading });
  const p = text => new Paragraph(text);
  const count = s => results.filter(r => r.status === s).length;
  const doc = new Document({ sections: [{ children: [
    h('Test Plan and Summary Report', 'Title'), p(url), p(new Date().toDateString()),
    h('Objective and scope'), p('Check page health and the listed user flows of the website above.'),
    h('Approach and environment'), p('Automated black-box testing in headless Chromium, at desktop and mobile widths.'),
    h('Exit criteria'), p('No open High priority defects and all review items confirmed.'),
    h('Results'), p(statuses.map(s => `${s}: ${count(s)}`).join(', ')),
    new Table({ width: { size: 9000, type: WidthType.DXA }, columnWidths: [1200, 6000, 1800], rows: [['ID', 'Test', 'Status'], ...results.map((r, i) => [id(i), r.name, r.status])]
      .map(row => new TableRow({ children: row.map((v, i) => new TableCell({ width: { size: [1200, 6000, 1800][i], type: WidthType.DXA }, children: [p(String(v))] })) })) }),
    h('Limitations'), p('AI-written tests can be wrong, so their failures are marked NEEDS REVIEW. Passing tests do not prove the site is defect-free.')
  ] }] });

  const zip = new AdmZip();
  zip.addFile('report.html', Buffer.from(html));
  zip.addFile('Test_Cases_and_Defects.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
  zip.addFile('Test_Plan_and_Report.docx', await Packer.toBuffer(doc));
  return zip.toBuffer();
}
