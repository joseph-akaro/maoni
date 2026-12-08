// CSV that is safe to open in spreadsheets (BR-11, NFR-08; CLAUDE.md section 7).
// A text cell starting with =, +, -, @ (or a tab or carriage return, which some
// spreadsheets skip before reading a formula) gets a leading apostrophe, so it is
// shown as text instead of run as a formula. Numbers are written as numbers.

export type Cell = string | number | null;

const FORMULA_START = /^[=+\-@\t\r]/;

export function neutralise(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

function cell(value: Cell): string {
  if (value === null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  return `"${neutralise(value).replaceAll('"', '""')}"`;
}

// RFC 4180 rows with CRLF line ends, prefixed with a byte-order mark so Excel
// reads the file as UTF-8.
export function toCsv(rows: readonly (readonly Cell[])[]): string {
  return `﻿${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
