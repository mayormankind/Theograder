/** Escape a value for interpolation into HTML email bodies. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * CSV cell: quote/escape per RFC 4180 and neutralise spreadsheet
 * formula injection (leading =, +, -, @, tab, CR) with a leading
 * apostrophe, which Excel/Sheets render as text.
 */
export function csvCell(value: unknown): string {
  // Real numbers are data, not formulas; only text cells are prefixed.
  if (typeof value === "number" && Number.isFinite(value)) {
    return `"${value}"`;
  }
  let text = value === null || value === undefined ? "" : String(value);
  // Formula injection edge cases: leading whitespace/BOM/zero-width
  // characters, tab/CR separators, and the | / % DDE-style leaders some
  // spreadsheet apps also evaluate.
  const stripped = text.replace(/^[\s\uFEFF\u200B\u200C\u200D]+/, "");
  if (/^[=+\-@|%]/.test(stripped) || /^[\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) lines.push(row.map(csvCell).join(","));
  // BOM so Excel reads UTF-8 names correctly.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
