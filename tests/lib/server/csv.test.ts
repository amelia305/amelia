import { describe, it, expect } from 'vitest';
import { parseEmployeeCsv, mapRoleLabel } from '$lib/server/csv';

// ─── parseEmployeeCsv ─────────────────────────────────────────────────────────

describe('parseEmployeeCsv', () => {
  it('parses 3 valid rows', () => {
    const csv = `nombre,cedula,rol,email
Ana García,12345678,Directivo,ana@co.com
Juan Pérez,87654321,Mando Medio,juan@co.com
Carlos López,11223344,Operativo,carlos@co.com`;

    const result = parseEmployeeCsv(csv);
    expect(result.rows).toHaveLength(3);
    expect(result.parseErrors).toHaveLength(0);
    // rows now carry { row, data } — access fields via .data
    expect(result.rows[0].data).toEqual({
      nombre: 'Ana García',
      cedula: '12345678',
      rol: 'Directivo',
      email: 'ana@co.com',
    });
  });

  it('strips UTF-8 BOM prefix', () => {
    // BOM character at the start
    const csv = `﻿nombre,cedula,rol,email
Ana García,12345678,Directivo,ana@co.com`;

    const result = parseEmployeeCsv(csv);
    expect(result.rows).toHaveLength(1);
    expect(result.parseErrors).toHaveLength(0);
    expect(result.rows[0].data.nombre).toBe('Ana García');
  });

  it('handles missing cedula column — parse error for all rows', () => {
    const csv = `nombre,rol,email
Ana García,Directivo,ana@co.com
Juan Pérez,Mando Medio,juan@co.com`;

    const result = parseEmployeeCsv(csv);
    expect(result.rows).toHaveLength(0);
    expect(result.parseErrors).toHaveLength(2);
    expect(result.parseErrors[0].row).toBe(1);
    expect(result.parseErrors[1].row).toBe(2);
  });

  it('processes mixed valid + invalid rows', () => {
    // Row 3 has an empty cedula — structural parse error
    const csv = `nombre,cedula,rol,email
Ana García,12345678,Directivo,ana@co.com
Juan Pérez,87654321,Mando Medio,juan@co.com
Carlos,,Operativo,carlos@co.com`;

    const result = parseEmployeeCsv(csv);
    expect(result.rows).toHaveLength(2);
    expect(result.parseErrors).toHaveLength(1);
    expect(result.rows[0].data.nombre).toBe('Ana García');
    expect(result.rows[1].data.nombre).toBe('Juan Pérez');
    expect(result.parseErrors[0].row).toBe(3);
  });

  it('row numbers are 1-based and reflect original CSV position (not filtered-array index)', () => {
    // CSV positions: 1=valid, 2=bad (empty cedula), 3=valid
    // After Fix 1, valid rows carry their original position — row 1 → row:1, row 3 → row:3
    const csv = `nombre,cedula,rol,email
Valid One,111,Directivo,valid1@co.com
Bad Row,,Directivo,valid2@co.com
Valid Three,333,Operativo,valid3@co.com`;

    const result = parseEmployeeCsv(csv);
    expect(result.rows).toHaveLength(2);
    expect(result.parseErrors).toHaveLength(1);
    // Original positions are preserved
    expect(result.rows[0].row).toBe(1);
    expect(result.rows[1].row).toBe(3);
    expect(result.parseErrors[0].row).toBe(2);
  });

  it('a row with a malformed-but-present email is a valid parsed row (not a parseError)', () => {
    // Fix 2: CsvRowSchema email is now z.string().min(1), so format errors reach
    // bulkCreateEmployeesFromCsv where invalid_email fires — not at parse time.
    const csv = `nombre,cedula,rol,email
Ana García,12345678,Directivo,not-an-email`;

    const result = parseEmployeeCsv(csv);
    expect(result.rows).toHaveLength(1);
    expect(result.parseErrors).toHaveLength(0);
    expect(result.rows[0].data.email).toBe('not-an-email');
    expect(result.rows[0].row).toBe(1);
  });

  it('a row with a missing email column is still a parseError', () => {
    const csv = `nombre,cedula,rol,email
Ana García,12345678,Directivo,`;

    const result = parseEmployeeCsv(csv);
    // Empty string fails z.string().min(1)
    expect(result.rows).toHaveLength(0);
    expect(result.parseErrors).toHaveLength(1);
    expect(result.parseErrors[0].row).toBe(1);
  });

  it('returns empty arrays for empty CSV (header only)', () => {
    const csv = `nombre,cedula,rol,email`;

    const result = parseEmployeeCsv(csv);
    expect(result.rows).toHaveLength(0);
    expect(result.parseErrors).toHaveLength(0);
  });
});

// ─── mapRoleLabel ────────────────────────────────────────────────────────────

describe('mapRoleLabel', () => {
  it('maps "Directivo" case-insensitively', () => {
    expect(mapRoleLabel('Directivo')).toBe('executive');
    expect(mapRoleLabel('directivo')).toBe('executive');
    expect(mapRoleLabel('DIRECTIVO')).toBe('executive');
    expect(mapRoleLabel('DiReCtIvO')).toBe('executive');
  });

  it('maps "Mando Medio" case-insensitively', () => {
    expect(mapRoleLabel('Mando Medio')).toBe('middleManagement');
    expect(mapRoleLabel('mando medio')).toBe('middleManagement');
    expect(mapRoleLabel('MANDO MEDIO')).toBe('middleManagement');
    expect(mapRoleLabel('Mando medio')).toBe('middleManagement');
  });

  it('maps "Operativo" case-insensitively', () => {
    expect(mapRoleLabel('Operativo')).toBe('operational');
    expect(mapRoleLabel('operativo')).toBe('operational');
    expect(mapRoleLabel('OPERATIVO')).toBe('operational');
  });

  it('returns null for unrecognised labels', () => {
    expect(mapRoleLabel('gerente')).toBeNull();
    expect(mapRoleLabel('supervisor')).toBeNull();
    expect(mapRoleLabel('Jefe')).toBeNull();
    expect(mapRoleLabel('')).toBeNull();
    expect(mapRoleLabel('unknown')).toBeNull();
  });

  it('handles accents (NFD normalisation)', () => {
    // "Dirèctîvo" with accents — after NFD normalisation should match "directivo"
    const accentedInput = 'Dirèctîvo';
    const result = mapRoleLabel(accentedInput);
    expect(result).toBe('executive');
  });
});
