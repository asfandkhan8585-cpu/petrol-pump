'use strict';

/* =========================================================================
   PDF EXPORT — build a clean, standalone, well-structured PDF document and
   hand the HTML to the main process (Electron printToPDF). Every downloadable
   report in the app funnels through here so the layout is always consistent.

   A "section" is: { heading, headers:[...], rows:[[cell,...],...], align:[...],
   foot:[cell,...]|null, note }. A cell is either a plain string/number (already
   formatted with money()/nf()), or { t, cls } for coloured text (pos/neg).
   ========================================================================= */
const PDF_CSS = `
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{font-family:'Segoe UI',Arial,sans-serif;color:#1f2733;font-size:12px;line-height:1.45}
  .head{display:flex;justify-content:space-between;align-items:flex-start;
    border-bottom:3px solid #FBCE07;padding-bottom:12px;margin-bottom:18px}
  .head .station{font-size:21px;font-weight:800;letter-spacing:.2px}
  .head .brand{color:#8a93a6;font-size:11.5px;margin-top:2px}
  .head .right{text-align:right}
  .head .title{font-size:16px;font-weight:700}
  .head .meta{color:#55617a;font-size:11px;margin-top:3px}
  h2.section{font-size:13px;font-weight:700;margin:20px 0 8px;
    border-left:4px solid #FBCE07;padding-left:9px}
  .section-note{font-size:10.5px;color:#8a93a6;margin:-4px 0 8px}
  table{width:100%;border-collapse:collapse;margin-bottom:6px}
  th,td{border:1px solid #c9d0da;padding:6px 9px;text-align:left;font-size:11px;vertical-align:top}
  th{background:#eef1f5;text-transform:uppercase;font-size:9.5px;letter-spacing:.4px;color:#55617a}
  td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;
    font-family:'Consolas',monospace}
  tbody tr:nth-child(even){background:#f7f8fa}
  tfoot td{font-weight:800;background:#fbf7df;border-top:2px solid #c9d0da}
  .neg{color:#c8312f}.pos{color:#15935b}
  .empty-row td{text-align:center;color:#8a93a6;font-style:italic}
  .foot-note{margin-top:26px;color:#8a93a6;font-size:10px;
    border-top:1px solid #e7ebf0;padding-top:8px}
  thead{display:table-header-group}        /* repeat header on each page */
  tr{break-inside:avoid;page-break-inside:avoid}
`;
function pdfCell(c) {
  if (c && typeof c === 'object') return `<span class="${esc(c.cls || '')}">${esc(c.t)}</span>`;
  return esc(c == null ? '' : c);
}
function buildPdfHTML({ title, period, sections }) {
  const station = esc(DB.settings.stationName || 'Kamar Mashani F/S');
  const brand   = esc(DB.settings.brand || '');
  const gen = `${ymd(new Date())} ${hm(new Date())}`;
  const secHtml = sections.map(s => {
    const align = s.align || [];
    const head = `<tr>${s.headers.map((h, i) => `<th class="${align[i] === 'num' ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr>`;
    const body = (s.rows && s.rows.length)
      ? s.rows.map(row => `<tr>${row.map((c, i) => `<td class="${align[i] === 'num' ? 'num' : ''}">${pdfCell(c)}</td>`).join('')}</tr>`).join('')
      : `<tr class="empty-row"><td colspan="${s.headers.length}">No records in this period.</td></tr>`;
    const foot = s.foot
      ? `<tfoot><tr>${s.foot.map((c, i) => `<td class="${align[i] === 'num' ? 'num' : ''}">${pdfCell(c)}</td>`).join('')}</tr></tfoot>`
      : '';
    return `<h2 class="section">${esc(s.heading)}</h2>${s.note ? `<div class="section-note">${esc(s.note)}</div>` : ''}<table><thead>${head}</thead><tbody>${body}</tbody>${foot}</table>`;
  }).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><style>${PDF_CSS}</style></head>
  <body><div>
    <div class="head">
      <div><div class="station">${station}</div><div class="brand">${brand ? brand + ' · ' : ''}Fuel Station</div></div>
      <div class="right">
        <div class="title">${esc(title)}</div>
        ${period ? `<div class="meta">Period: ${esc(period)}</div>` : ''}
        <div class="meta">Generated: ${esc(gen)}</div>
      </div>
    </div>
    ${secHtml}
    <div class="foot-note">Kamar Mashani F/S management software · all amounts in PKR (Rs).</div>
  </div></body></html>`;
}
function savePdf(filename, title, period, sections) {
  toast('Choose "Save as PDF" in the print window', 'ok');
  window.api.printHTML(buildPdfHTML({ title, period, sections }), filename.replace(/\.pdf$/i, ''));
}
const periodLabel = (from, to) => `${from || 'start'} to ${to || 'today'}`;
