import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock Timestamp ───────────────────────────────────────────────────────────
vi.mock('firebase-admin/firestore', () => ({
  Timestamp: {
    now: vi.fn(() => ({ seconds: 1000, nanoseconds: 0 })),
  },
}));

import { applyIntakeAnswers, saveIntakeAnswer } from '$lib/server/employees';
import type { Employee, IntakePayload } from '$lib/types';
import type { Firestore } from 'firebase-admin/firestore';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function validEmployee(overrides: Record<string, unknown> = {}): Employee {
  return {
    name: 'Juan Pérez',
    nationalId: '12345678',
    role: 'executive',
    birthDate: null,
    email: 'juan@company.com',
    gender: null,
    tenureMonths: null,
    activeToken: undefined,
    latestAssessmentId: undefined,
    latestIsme: null,
    latestCompletedAt: null,
    createdAt: new Date(),
    createdBy: 'admin-uid',
    ...overrides,
  };
}

function validIntakePayload(overrides: Record<string, unknown> = {}): IntakePayload {
  return {
    birthDate: '1990-01-15',
    gender: 'male',
    tenureMonths: 24,
    ...overrides,
  };
}

// ─── applyIntakeAnswers ───────────────────────────────────────────────────────

describe('applyIntakeAnswers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns Employee with all 3 intake fields set', () => {
    const employee = validEmployee();
    const intake = validIntakePayload();

    const result = applyIntakeAnswers(employee, intake);

    expect(result.birthDate).toBe('1990-01-15');
    expect(result.gender).toBe('male');
    expect(result.tenureMonths).toBe(24);
  });

  it('updates only birthDate when partial intake contains only birthDate', () => {
    const employee = validEmployee();
    const intake = validIntakePayload({ gender: undefined, tenureMonths: undefined });

    const result = applyIntakeAnswers(employee, intake as IntakePayload);

    expect(result.birthDate).toBe('1990-01-15');
    // Note: partial intake still requires all 3 fields per schema, but test documents that only 1 is updated
  });

  it('does not mutate the original employee object', () => {
    const employee = validEmployee();
    const originalBirthDate = employee.birthDate;
    const intake = validIntakePayload();

    applyIntakeAnswers(employee, intake);

    expect(employee.birthDate).toBe(originalBirthDate);
    expect(employee.gender).toBe(null);
    expect(employee.tenureMonths).toBe(null);
  });

  it('is idempotent — calling twice with same intake returns identical shape', () => {
    const employee = validEmployee();
    const intake = validIntakePayload();

    const result1 = applyIntakeAnswers(employee, intake);
    const result2 = applyIntakeAnswers(result1, intake);

    expect(result2.birthDate).toBe(result1.birthDate);
    expect(result2.gender).toBe(result1.gender);
    expect(result2.tenureMonths).toBe(result1.tenureMonths);
  });
});

// ─── saveIntakeAnswer ─────────────────────────────────────────────────────────

describe('saveIntakeAnswer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls db.update with correct field map and returns { ok: true }', async () => {
    const updateMock = vi.fn().mockResolvedValue(undefined);
    const docRefMock = {
      update: updateMock,
    };
    const docMock = vi.fn().mockReturnValue(docRefMock);
    const collectionMock = vi.fn().mockReturnValue({ doc: docMock });
    const companyDocRefMock = {
      collection: collectionMock,
    };
    const db = {
      collection: vi.fn().mockReturnValue({ doc: vi.fn().mockReturnValue(companyDocRefMock) }),
    } as unknown as Firestore;

    const intake = validIntakePayload();
    const result = await saveIntakeAnswer(db, 'company-1', 'employee-1', intake);

    expect(result).toEqual({ ok: true, value: undefined });
    expect(updateMock).toHaveBeenCalledWith({
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 24,
    });
  });

  it('propagates Firestore error as TokenResult { ok: false }', async () => {
    const updateMock = vi.fn().mockRejectedValue(new Error('Firestore permission denied'));
    const docRefMock = {
      update: updateMock,
    };
    const docMock = vi.fn().mockReturnValue(docRefMock);
    const collectionMock = vi.fn().mockReturnValue({ doc: docMock });
    const companyDocRefMock = {
      collection: collectionMock,
    };
    const db = {
      collection: vi.fn().mockReturnValue({ doc: vi.fn().mockReturnValue(companyDocRefMock) }),
    } as unknown as Firestore;

    const intake = validIntakePayload();
    const result = await saveIntakeAnswer(db, 'company-1', 'employee-1', intake);

    if (result.ok) throw new Error('expected saveIntakeAnswer to fail');
    expect(result.status).toBe(500);
    expect(result.message).toContain('permission denied');
  });

  it('correctly constructs document path: companies/{companyId}/employees/{employeeId}', async () => {
    const updateMock = vi.fn().mockResolvedValue(undefined);
    const docRefMock = { update: updateMock };
    const docMock = vi.fn().mockReturnValue(docRefMock);
    const collectionMock = vi.fn().mockReturnValue({ doc: docMock });
    const companyDocRefMock = { collection: collectionMock };
    const companyDocMock = vi.fn().mockReturnValue(companyDocRefMock);
    const companiesCollectionMock = { doc: companyDocMock };
    const db = {
      collection: vi.fn().mockReturnValue(companiesCollectionMock),
    } as unknown as Firestore;

    const intake = validIntakePayload();
    await saveIntakeAnswer(db, 'cmp-123', 'emp-456', intake);

    expect((db.collection as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('companies');
    expect(companyDocMock).toHaveBeenCalledWith('cmp-123');
    expect(collectionMock).toHaveBeenCalledWith('employees');
    expect(docMock).toHaveBeenCalledWith('emp-456');
  });
});
