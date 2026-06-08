import Papa from 'papaparse';
import type { Role } from '$lib/types';
import { CsvRowSchema, type CsvRow } from '$lib/types';

// ─── Parse result ─────────────────────────────────────────────────────────────

export interface ParseEmployeeCsvResult {
  /** Valid rows, each carrying the original 1-based CSV position (header excluded). */
  rows: Array<{ row: number; data: CsvRow }>;
  parseErrors: Array<{ row: number; message: string }>;
}

// ─── Role label map ───────────────────────────────────────────────────────────

/**
 * Normalise a Spanish role label (case- and accent-insensitive) to the
 * internal Role enum value. Returns null for unrecognised labels.
 * No `as` casts — lookup via a typed Record with an `in` guard.
 */
const ROLE_LABEL_MAP: Record<string, Role> = {
  directivo: 'executive',
  'mando medio': 'middleManagement',
  operativo: 'operational',
};

export function mapRoleLabel(label: string): Role | null {
  const normalised = label
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '');
  return normalised in ROLE_LABEL_MAP ? (ROLE_LABEL_MAP[normalised] ?? null) : null;
}

// ─── CSV parser ───────────────────────────────────────────────────────────────

type RowOutcome =
  | { kind: 'ok'; row: number; data: CsvRow }
  | { kind: 'err'; entry: { row: number; message: string } };

/**
 * Parse an employee CSV string into validated rows and per-row parse errors.
 *
 * - Strips UTF-8 BOM before parsing.
 * - Uses papaparse with `header: true, skipEmptyLines: true`.
 * - Validates each data row with `CsvRowSchema.safeParse`.
 * - Row numbers are 1-based (first data row after header = 1).
 * - Valid rows carry their original CSV position as `row` so that downstream
 *   consumers do not need to re-derive position by array index (which is wrong
 *   when parse-error rows are interleaved with valid rows).
 */
export function parseEmployeeCsv(input: string): ParseEmployeeCsvResult {
  // Strip UTF-8 BOM if present
  const cleaned = input.startsWith('﻿') ? input.slice(1) : input;

  const result = Papa.parse<Record<string, unknown>>(cleaned, {
    header: true,
    skipEmptyLines: true,
  });

  const outcomes: RowOutcome[] = result.data.map((rawRow, i) => {
    const rowNumber = i + 1; // 1-based
    const parsed = CsvRowSchema.safeParse(rawRow);
    if (parsed.success) {
      return { kind: 'ok', row: rowNumber, data: parsed.data } satisfies RowOutcome;
    }
    const message = parsed.error.errors.map((e) => e.message).join('; ');
    return { kind: 'err', entry: { row: rowNumber, message } } satisfies RowOutcome;
  });

  return {
    rows: outcomes.flatMap((o) => (o.kind === 'ok' ? [{ row: o.row, data: o.data }] : [])),
    parseErrors: outcomes.flatMap((o) => (o.kind === 'err' ? [o.entry] : [])),
  };
}
