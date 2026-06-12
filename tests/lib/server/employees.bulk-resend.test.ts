import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock orchestrateInvitation ───────────────────────────────────────────────
const { mockOrchestrate } = vi.hoisted(() => ({
  mockOrchestrate: vi.fn(),
}));

vi.mock('$lib/server/invitation', () => ({
  orchestrateInvitation: mockOrchestrate,
}));

import { bulkResendInvitations } from '$lib/server/employees';
import type { Firestore } from 'firebase-admin/firestore';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeGetFirestore(employees: Record<string, { exists: boolean; data: unknown }>) {
  // Mock for the employees collection docs
  const employeesRef = {
    doc: vi.fn((employeeId: string) => ({
      get: vi.fn().mockResolvedValue({
        exists: employees[employeeId]?.exists ?? false,
        data: () => employees[employeeId]?.data ?? undefined,
      }),
    })),
  };

  // Mock for company reference
  const companyRef = {
    collection: vi.fn((collName) => {
      if (collName === 'employees') return employeesRef;
      return {};
    }),
  };

  // Mock for Firestore
  const db = {
    collection: vi.fn().mockReturnValue({ doc: vi.fn().mockReturnValue(companyRef) }),
  } as unknown as Firestore;

  return db;
}

// ─── bulkResendInvitations ────────────────────────────────────────────────────

describe('bulkResendInvitations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('employee with latestAssessmentId set → outcome ineligible; orchestrateInvitation never called', async () => {
    const db = makeGetFirestore({
      'emp-1': {
        exists: true,
        data: {
          name: 'Ana García',
          email: 'ana@co.com',
          role: 'executive',
          nationalId: '12345678',
          latestAssessmentId: 'assess-123', // Set — ineligible
          latestExcludedReason: null,
          archived: false,
          activeToken: 'token-1',
          createdAt: new Date('2024-01-01'),
          createdBy: 'user-1',
        },
      },
    });

    const result = await bulkResendInvitations(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
      },
      'cmp-1',
      'user-1',
      ['emp-1']
    );

    expect(result).toEqual([{ employeeId: 'emp-1', outcome: 'ineligible' }]);
    expect(mockOrchestrate).not.toHaveBeenCalled();
  });

  it('employee with latestExcludedReason set → outcome ineligible; orchestrateInvitation never called', async () => {
    const db = makeGetFirestore({
      'emp-2': {
        exists: true,
        data: {
          name: 'Juan Pérez',
          email: 'juan@co.com',
          role: 'executive',
          nationalId: '87654321',
          latestAssessmentId: undefined,
          latestExcludedReason: 'insufficient_tenure', // Set — ineligible
          archived: false,
          activeToken: 'token-2',
          createdAt: new Date('2024-01-01'),
          createdBy: 'user-1',
        },
      },
    });

    const result = await bulkResendInvitations(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
      },
      'cmp-1',
      'user-1',
      ['emp-2']
    );

    expect(result).toEqual([{ employeeId: 'emp-2', outcome: 'ineligible' }]);
    expect(mockOrchestrate).not.toHaveBeenCalled();
  });

  it('eligible employee, orchestrateInvitation returns { ok: true } → outcome sent', async () => {
    const db = makeGetFirestore({
      'emp-3': {
        exists: true,
        data: {
          name: 'Carlos López',
          email: 'carlos@co.com',
          role: 'executive',
          nationalId: '11223344',
          latestAssessmentId: undefined,
          latestExcludedReason: null,
          archived: false,
          activeToken: 'token-3',
          createdAt: new Date('2024-01-01'),
          createdBy: 'user-1',
        },
      },
    });

    mockOrchestrate.mockResolvedValue({ ok: true, email: 'carlos@co.com' });

    const result = await bulkResendInvitations(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
      },
      'cmp-1',
      'user-1',
      ['emp-3']
    );

    expect(result).toEqual([{ employeeId: 'emp-3', outcome: 'sent' }]);
    expect(mockOrchestrate).toHaveBeenCalledTimes(1);
    expect(mockOrchestrate).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: 'emp-3',
        employeeName: 'Carlos López',
        employeeEmail: 'carlos@co.com',
        activeToken: 'token-3',
      })
    );
  });

  it('eligible employee, orchestrateInvitation returns { ok: false } → outcome failed', async () => {
    const db = makeGetFirestore({
      'emp-4': {
        exists: true,
        data: {
          name: 'María González',
          email: 'maria@co.com',
          role: 'executive',
          nationalId: '44556677',
          latestAssessmentId: undefined,
          latestExcludedReason: null,
          archived: false,
          activeToken: 'token-4',
          createdAt: new Date('2024-01-01'),
          createdBy: 'user-1',
        },
      },
    });

    mockOrchestrate.mockResolvedValue({ ok: false, email: 'maria@co.com' });

    const result = await bulkResendInvitations(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
      },
      'cmp-1',
      'user-1',
      ['emp-4']
    );

    expect(result).toEqual([{ employeeId: 'emp-4', outcome: 'failed' }]);
    expect(mockOrchestrate).toHaveBeenCalledTimes(1);
  });

  it('mixed batch of 3 (1 ineligible, 1 sent, 1 failed) → all outcomes in submitted order', async () => {
    const db = makeGetFirestore({
      'emp-ineligible': {
        exists: true,
        data: {
          name: 'Ineligible',
          email: 'ineligible@co.com',
          role: 'executive',
          nationalId: '99999999',
          latestAssessmentId: 'assess-999', // Ineligible
          latestExcludedReason: null,
          archived: false,
          createdAt: new Date('2024-01-01'),
          createdBy: 'user-1',
        },
      },
      'emp-sent': {
        exists: true,
        data: {
          name: 'Sent Employee',
          email: 'sent@co.com',
          role: 'executive',
          nationalId: '88888888',
          latestAssessmentId: undefined,
          latestExcludedReason: null,
          archived: false,
          activeToken: 'token-sent',
          createdAt: new Date('2024-01-01'),
          createdBy: 'user-1',
        },
      },
      'emp-failed': {
        exists: true,
        data: {
          name: 'Failed Employee',
          email: 'failed@co.com',
          role: 'executive',
          nationalId: '77777777',
          latestAssessmentId: undefined,
          latestExcludedReason: null,
          archived: false,
          activeToken: 'token-failed',
          createdAt: new Date('2024-01-01'),
          createdBy: 'user-1',
        },
      },
    });

    mockOrchestrate
      .mockResolvedValueOnce({ ok: true, email: 'sent@co.com' })
      .mockResolvedValueOnce({ ok: false, email: 'failed@co.com' });

    const result = await bulkResendInvitations(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
      },
      'cmp-1',
      'user-1',
      ['emp-ineligible', 'emp-sent', 'emp-failed']
    );

    expect(result).toEqual([
      { employeeId: 'emp-ineligible', outcome: 'ineligible' },
      { employeeId: 'emp-sent', outcome: 'sent' },
      { employeeId: 'emp-failed', outcome: 'failed' },
    ]);
    expect(mockOrchestrate).toHaveBeenCalledTimes(2);
  });

  it('employee ID not found under companyId (empty doc snap) → outcome ineligible, no throw', async () => {
    const db = makeGetFirestore({
      'emp-missing': {
        exists: false,
        data: undefined,
      },
    });

    const result = await bulkResendInvitations(
      {
        db,
        resend: {} as any,
        from: 'test@test.com',
        baseUrl: 'http://test',
      },
      'cmp-1',
      'user-1',
      ['emp-missing']
    );

    expect(result).toEqual([{ employeeId: 'emp-missing', outcome: 'ineligible' }]);
    expect(mockOrchestrate).not.toHaveBeenCalled();
  });
});
