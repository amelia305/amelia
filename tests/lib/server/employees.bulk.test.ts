import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock Timestamp ───────────────────────────────────────────────────────────
vi.mock('firebase-admin/firestore', () => ({
  Timestamp: {
    now: vi.fn(() => ({ seconds: 1000, nanoseconds: 0 })),
  },
  FieldValue: {
    increment: vi.fn((n: number) => ({ _type: 'increment', _value: n })),
    delete: vi.fn(() => ({ _type: 'delete' })),
  },
}));

// ─── Mock orchestrateInvitation ───────────────────────────────────────────────
const { mockOrchestrate } = vi.hoisted(() => ({
  mockOrchestrate: vi.fn(),
}));

vi.mock('$lib/server/invitation', () => ({
  orchestrateInvitation: mockOrchestrate,
}));

import { bulkCreateEmployeesFromCsv } from '$lib/server/employees';
import type { Firestore } from 'firebase-admin/firestore';
import type { CsvRow } from '$lib/types';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Wrap a plain CsvRow array with 1-based row numbers (simulates parseEmployeeCsv output). */
function withRowNumbers(rows: CsvRow[]): Array<{ row: number; data: CsvRow }> {
  return rows.map((data, i) => ({ row: i + 1, data }));
}

function makeSelectFirestore(existingNationalIds: string[]) {
  const docs = existingNationalIds.map((id, idx) => ({
    id: `emp-${idx}`,
    data: () => ({ nationalId: id }),
  }));
  const snap = { docs };

  // For the pre-fetch `.select('nationalId').get()` query
  const selectMock = vi.fn().mockReturnValue({ get: vi.fn().mockResolvedValue(snap) });

  // Counter for generating unique employee IDs
  let docCounter = 0;

  // Mock for the employees collection used in both pre-fetch and createEmployee
  const employeesRef = {
    select: selectMock,
    doc: vi.fn(() => {
      const docId = `emp-${++docCounter}`;
      return {
        set: vi.fn().mockResolvedValue(undefined),
        id: docId,
      };
    }),
  };

  // Mock for the audit collection used in createEmployee
  const auditRef = {
    doc: vi.fn(() => ({
      set: vi.fn().mockResolvedValue(undefined),
    })),
  };

  // Mock for company reference
  const companyRef = {
    collection: vi.fn((collName) => {
      if (collName === 'employees') return employeesRef;
      if (collName === 'audit') return auditRef;
      return {};
    }),
  };

  // Mock for Firestore with transaction support
  const db = {
    collection: vi.fn().mockReturnValue({ doc: vi.fn().mockReturnValue(companyRef) }),
    runTransaction: vi.fn(async (cb: (t: any) => Promise<void>) => {
      // Simple transaction stub
      const tx = {
        set: vi.fn().mockResolvedValue(undefined),
        update: vi.fn().mockResolvedValue(undefined),
        get: vi.fn().mockResolvedValue({ exists: false }),
      };
      return cb(tx);
    }),
  } as unknown as Firestore;

  return {
    db,
    selectMock,
  };
}

// ─── bulkCreateEmployeesFromCsv ────────────────────────────────────────────────

describe('bulkCreateEmployeesFromCsv', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns empty array for zero rows', async () => {
    const { db } = makeSelectFirestore([]);
    const result = await bulkCreateEmployeesFromCsv(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
        companyName: 'Test Co',
      },
      'cmp-1',
      'user-1',
      []
    );

    expect(result).toHaveLength(0);
  });

  it('creates 3 valid employees with no duplicates', async () => {
    const { db } = makeSelectFirestore([]);

    mockOrchestrate.mockResolvedValue({ ok: true, email: '' });

    const rows = withRowNumbers([
      { nombre: 'Ana García', cedula: '12345678', rol: 'Directivo', email: 'ana@co.com' },
      { nombre: 'Juan Pérez', cedula: '87654321', rol: 'Mando Medio', email: 'juan@co.com' },
      { nombre: 'Carlos López', cedula: '11223344', rol: 'Operativo', email: 'carlos@co.com' },
    ]);

    const result = await bulkCreateEmployeesFromCsv(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
        companyName: 'Test Co',
      },
      'cmp-1',
      'user-1',
      rows
    );

    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ kind: 'created', employeeId: 'emp-1', row: 1 });
    expect(result[1]).toEqual({ kind: 'created', employeeId: 'emp-2', row: 2 });
    expect(result[2]).toEqual({ kind: 'created', employeeId: 'emp-3', row: 3 });
    expect(mockOrchestrate).toHaveBeenCalledTimes(3);
  });

  it('skips pre-existing duplicate cedula', async () => {
    const { db } = makeSelectFirestore(['87654321']); // Juan's cedula already exists

    mockOrchestrate.mockResolvedValue({ ok: true, email: '' });

    const rows = withRowNumbers([
      { nombre: 'Ana García', cedula: '12345678', rol: 'Directivo', email: 'ana@co.com' },
      { nombre: 'Juan Pérez', cedula: '87654321', rol: 'Mando Medio', email: 'juan@co.com' },
      { nombre: 'Carlos López', cedula: '11223344', rol: 'Operativo', email: 'carlos@co.com' },
    ]);

    const result = await bulkCreateEmployeesFromCsv(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
        companyName: 'Test Co',
      },
      'cmp-1',
      'user-1',
      rows
    );

    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ kind: 'created', employeeId: 'emp-1', row: 1 });
    expect(result[1]).toEqual({ kind: 'skipped', reason: 'duplicate_cedula', row: 2 });
    expect(result[2]).toEqual({ kind: 'created', employeeId: 'emp-2', row: 3 });
    expect(mockOrchestrate).toHaveBeenCalledTimes(2);
  });

  it('detects in-batch duplicate cedula (same cedula in rows 1 and 3, neither pre-existing)', async () => {
    const { db } = makeSelectFirestore([]); // No pre-existing cedulas

    mockOrchestrate.mockResolvedValue({ ok: true, email: '' });

    const rows = withRowNumbers([
      { nombre: 'Ana García', cedula: '12345678', rol: 'Directivo', email: 'ana@co.com' },
      { nombre: 'Juan Pérez', cedula: '87654321', rol: 'Mando Medio', email: 'juan@co.com' },
      { nombre: 'Ana García Duplicate', cedula: '12345678', rol: 'Operativo', email: 'ana.dup@co.com' },
    ]);

    const result = await bulkCreateEmployeesFromCsv(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
        companyName: 'Test Co',
      },
      'cmp-1',
      'user-1',
      rows
    );

    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ kind: 'created', employeeId: 'emp-1', row: 1 });
    expect(result[1]).toEqual({ kind: 'created', employeeId: 'emp-2', row: 2 });
    expect(result[2]).toEqual({ kind: 'skipped', reason: 'duplicate_cedula', row: 3 });
    expect(mockOrchestrate).toHaveBeenCalledTimes(2);
  });

  it('skips invalid role label', async () => {
    const { db } = makeSelectFirestore([]);

    mockOrchestrate.mockResolvedValue({ ok: true, email: '' });

    const rows = withRowNumbers([
      { nombre: 'Ana García', cedula: '12345678', rol: 'Directivo', email: 'ana@co.com' },
      { nombre: 'Juan Pérez', cedula: '87654321', rol: 'Gerente', email: 'juan@co.com' },
    ]);

    const result = await bulkCreateEmployeesFromCsv(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
        companyName: 'Test Co',
      },
      'cmp-1',
      'user-1',
      rows
    );

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ kind: 'created', employeeId: 'emp-1', row: 1 });
    expect(result[1]).toEqual({ kind: 'skipped', reason: 'invalid_role', row: 2 });
    expect(mockOrchestrate).toHaveBeenCalledTimes(1);
  });

  it('skips invalid email — fires invalid_email (not parse_error) via the real path', async () => {
    // Fix 2: CsvRowSchema now only checks email is non-empty, so a structurally-complete
    // row with a bad email reaches bulkCreateEmployeesFromCsv. The z.string().email()
    // guard here fires and produces reason: 'invalid_email'.
    const { db } = makeSelectFirestore([]);

    mockOrchestrate.mockResolvedValue({ ok: true, email: '' });

    // Rows are passed with explicit row numbers (as parseEmployeeCsv now provides).
    const rows: Array<{ row: number; data: CsvRow }> = [
      { row: 1, data: { nombre: 'Ana García', cedula: '12345678', rol: 'Directivo', email: 'ana@co.com' } },
      { row: 2, data: { nombre: 'Juan Pérez', cedula: '87654321', rol: 'Mando Medio', email: 'not-an-email' } },
    ];

    const result = await bulkCreateEmployeesFromCsv(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
        companyName: 'Test Co',
      },
      'cmp-1',
      'user-1',
      rows
    );

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ kind: 'created', employeeId: 'emp-1', row: 1 });
    expect(result[1]).toEqual({ kind: 'skipped', reason: 'invalid_email', row: 2 });
    expect(mockOrchestrate).toHaveBeenCalledTimes(1);
  });

  it('preserves original row numbers when parse-error rows are interleaved with valid rows', async () => {
    // Simulates what happens end-to-end when the CSV is:
    //   row 1 = valid
    //   row 2 = parse error (handled upstream by parseEmployeeCsv)
    //   row 3 = valid
    // parseEmployeeCsv returns rows with row:1 and row:3 (not row:1 and row:2).
    // bulkCreateEmployeesFromCsv must use the carried row number.
    const { db } = makeSelectFirestore([]);

    mockOrchestrate.mockResolvedValue({ ok: true, email: '' });

    // Rows have non-contiguous row numbers, reflecting interleaved parse errors upstream.
    const rows: Array<{ row: number; data: CsvRow }> = [
      { row: 1, data: { nombre: 'Ana García', cedula: '12345678', rol: 'Directivo', email: 'ana@co.com' } },
      { row: 3, data: { nombre: 'Carlos López', cedula: '11223344', rol: 'Operativo', email: 'carlos@co.com' } },
    ];

    const result = await bulkCreateEmployeesFromCsv(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
        companyName: 'Test Co',
      },
      'cmp-1',
      'user-1',
      rows
    );

    expect(result).toHaveLength(2);
    // Row numbers must come from the input, not from array index (i+1 would give row:2 for the second element).
    expect(result[0]).toEqual({ kind: 'created', employeeId: 'emp-1', row: 1 });
    expect(result[1]).toEqual({ kind: 'created', employeeId: 'emp-2', row: 3 });
    expect(mockOrchestrate).toHaveBeenCalledTimes(2);
  });

  it('passes companyName to orchestrateInvitation so Firestore fetch is skipped', async () => {
    const { db } = makeSelectFirestore([]);

    mockOrchestrate.mockResolvedValue({ ok: true, email: '' });

    const rows = withRowNumbers([
      { nombre: 'Ana García', cedula: '12345678', rol: 'Directivo', email: 'ana@co.com' },
    ]);

    await bulkCreateEmployeesFromCsv(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
        companyName: 'Acme Corp',
      },
      'cmp-1',
      'user-1',
      rows
    );

    // Verify orchestrateInvitation was called with companyName in the params
    expect(mockOrchestrate).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Acme Corp',
      })
    );
  });
});
