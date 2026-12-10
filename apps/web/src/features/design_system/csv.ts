export function csvCell(value: string): string {
  // Spreadsheet quoting alone does not prevent formula evaluation.
  const safe = /^\s*[=+@-]/u.test(value) || /^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
