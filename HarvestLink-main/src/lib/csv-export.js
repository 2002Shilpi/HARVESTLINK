/**
 * Exports tabular data cleanly to an Excel-compatible UTF-8 CSV file.
 */
function escapeCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadCsv(filename, columns, rows) {
  if (!rows?.length) return;
  const headerLine = columns.map((c) => escapeCell(c.label)).join(',');
  const dataLines = rows.map((row) =>
    columns.map((c) => escapeCell(typeof c.get === 'function' ? c.get(row) : row[c.key])).join(',')
  );
  const csvContent = `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
