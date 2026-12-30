/**
 * Quick Add companion: QuickBooks / CSV file upload and drag-drop importer.
 */
/** Render the CSV import card shown next to Quick Add Fixed Asset. */
export function renderImportCard(readOnly: boolean): string {
  if (readOnly) return '';
  return [
    '<section class="panel" id="csv-import"><h2>Import asset spreadsheet</h2>',
    '<p class="hint">Drop a fixed asset list from QuickBooks, Asset Keeper, Fixed Assets CS, or Sovereign. Unclear entries will be marked for your review.</p>',
    '<div id="csv-drop" class="dropzone" tabindex="0">Drop a spreadsheet here or choose a file</div>',
    '<form class="stack-form" id="csv-import-form">',
    '<input type="hidden" id="csv-csrf" name="csrf" value="" />',
    '<div class="field"><label for="csv-file">Spreadsheet file</label>',
    '<input id="csv-file" type="file" accept=".csv,text/csv" /></div>',
    '<div class="field"><label for="csv-format">Spreadsheet format</label>',
    '<select id="csv-format" name="format">',
    '<option value="auto" selected>Auto-detect</option>',
    '<option value="quickbooks-csv">QuickBooks Fixed Asset List</option>',
    '<option value="asset-keeper">Asset Keeper Pro</option>',
    '<option value="fixed-assets-cs">Fixed Assets CS</option>',
    '<option value="sovereign">Sovereign spreadsheet</option>',
    '</select></div>',
    '<div class="field field-submit"><button type="submit">Import spreadsheet</button></div>',
    '</form>',
    '<pre id="csv-import-status" class="hint" hidden></pre>',
    '</section>',
  ].join('');
}

/** Browser script: read the chosen/dropped CSV and POST it to /api/import-csv. */
export const CSV_IMPORT_SCRIPT = [
  '(function () {',
  "  'use strict';",
  "  var drop = document.getElementById('csv-drop');",
  "  var fileInput = document.getElementById('csv-file');",
  "  var form = document.getElementById('csv-import-form');",
  "  var formatEl = document.getElementById('csv-format');",
  "  var statusEl = document.getElementById('csv-import-status');",
  '  function show(text) { if (!statusEl) return; statusEl.hidden = false; statusEl.textContent = text; }',
  '  function sendCsv(text) {',
  "    var format = formatEl ? formatEl.value : 'auto';",
  "    var csrfEl = document.getElementById('license-csrf');",
  "    var csrf = csrfEl && csrfEl.value ? csrfEl.value : '';",
  "    fetch('/api/import-csv', { method: 'POST', headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf }, body: JSON.stringify({ csv: text, format: format, csrf: csrf }) })",
  '      .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })',
  '      .then(function (r) {',
  "        if (!r.ok) { show(r.body && r.body.error ? r.body.error : 'Import failed'); return; }",
  "        var warn = (r.body.warnings || []).map(function (w) { return w.message; }).join('\\n');",
  "        show('Imported ' + String(r.body.imported) + ' assets' + (warn ? '\\n' + warn : ''));",
  '        if (!warn) window.location.reload();',
  '      })',
  "      .catch(function () { show('Import failed'); });",
  '  }',
  '  function readFile(file) {',
  '    if (!file) return;',
  '    var reader = new FileReader();',
  '    reader.onload = function () { sendCsv(String(reader.result || \'\')); };',
  '    reader.readAsText(file);',
  '  }',
  "  if (form) form.addEventListener('submit', function (e) { e.preventDefault(); readFile(fileInput && fileInput.files ? fileInput.files[0] : null); });",
  "  if (drop) {",
  "    drop.addEventListener('dragover', function (e) { e.preventDefault(); });",
  "    drop.addEventListener('drop', function (e) { e.preventDefault(); var f = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null; readFile(f); });",
  '  }',
  '})();',
].join('\n');

/** Extra CSS for the CSV drop zone. */
export const CSV_IMPORT_CSS = '.dropzone{border:1px dashed var(--border);border-radius:8px;padding:16px;margin:10px 0;color:var(--ink);background:var(--bg-subtle);}';
