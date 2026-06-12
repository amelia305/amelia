import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Timestamp, FieldValue } from 'firebase-admin/firestore';
import { submitExcludedAssessment } from '$lib/server/assessments';
import type { Firestore } from 'firebase-admin/firestore';

vi.mock('$lib/server/firebase');
vi.mock('$lib/instrument/seed', () => ({
  INSTRUMENT_VERSION: 2,
  getQuestions: vi.fn(),
}));
vi.mock('$lib/server/tokens', () => ({
  markTokenCompleted: vi.fn(),
}));
vi.mock('$lib/server/scoring', () => ({
  scoreAnswers: vi.fn(),
  calculateIsme: vi.fn(),
  computeCompanyStats: vi.fn(),
}));

describe('submitExcludedAssessment', () => {
  let mockDb: Firestore;
  let mockTransaction: any;
  let mockTokenRef: any;
  let mockCompanyRef: any;
  let mockEmployeeRef: any;
  let mockAssessmentRef: any;
  let mockAuditRef: any;

  beforeEach(() => {
    // Reset mocks
    vi.clearAllMocks();

    // Mock assessment ref with auto-generated ID
    mockAssessmentRef = {
      id: 'assessment-001',
    };

    // Mock audit ref
    mockAuditRef = {
      id: 'audit-001',
    };

    // Mock employee ref
    mockEmployeeRef = {
      id: 'employee-001',
    };

    // Mock company ref
    mockCompanyRef = {
      collection: vi.fn((name) => {
        if (name === 'employees') return { doc: vi.fn(() => mockEmployeeRef) };
        if (name === 'assessments') return { doc: vi.fn(() => mockAssessmentRef) };
        if (name === 'audit') return { doc: vi.fn(() => mockAuditRef) };
        return {};
      }),
      id: 'company-001',
    };

    // Mock token ref
    mockTokenRef = {
      id: 'token-abc123',
    };

    // Mock transaction object
    mockTransaction = {
      get: vi.fn(),
      set: vi.fn(),
      update: vi.fn(),
    };

    // Mock Firestore db
    mockDb = {
      collection: vi.fn((name) => {
        if (name === 'tokens') return { doc: vi.fn(() => mockTokenRef) };
        if (name === 'companies') return { doc: vi.fn(() => mockCompanyRef) };
        return {};
      }),
      runTransaction: vi.fn(async (callback) => {
        return callback(mockTransaction);
      }),
    } as unknown as Firestore;
  });

  it('should write an excluded assessment with correct fields', async () => {
    // Mock token snapshot
    const tokenSnap = {
      data: () => ({
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
      }),
    };

    mockTransaction.get.mockResolvedValue(tokenSnap);

    const args = {
      tokenValue: 'token-abc123',
      companyId: 'company-001',
      employeeId: 'employee-001',
      role: 'operational' as const,
      tenureMonths: 2,
    };

    const result = await submitExcludedAssessment(mockDb, args);

    expect(result.assessmentId).toBe('assessment-001');
    expect(mockTransaction.set).toHaveBeenCalledWith(
      mockAssessmentRef,
      expect.objectContaining({
        employeeId: 'employee-001',
        role: 'operational',
        answers: [],
        scoresByPillar: null,
        isme: null,
        excludedFromStats: true,
        excludedReason: 'insufficient_tenure',
        excludedTenureMonths: 2,
      })
    );
  });

  it('should mark token as completed', async () => {
    const tokenSnap = {
      data: () => ({
        status: 'inProgress',
        expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
      }),
    };

    mockTransaction.get.mockResolvedValue(tokenSnap);

    const { markTokenCompleted } = await import('$lib/server/tokens');
    const args = {
      tokenValue: 'token-abc123',
      companyId: 'company-001',
      employeeId: 'employee-001',
      role: 'executive' as const,
      tenureMonths: 1,
    };

    await submitExcludedAssessment(mockDb, args);

    expect(markTokenCompleted).toHaveBeenCalled();
  });

  it('should update employee with latestExcludedReason', async () => {
    const tokenSnap = {
      data: () => ({
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
      }),
    };

    mockTransaction.get.mockResolvedValue(tokenSnap);

    const args = {
      tokenValue: 'token-abc123',
      companyId: 'company-001',
      employeeId: 'employee-001',
      role: 'middleManagement' as const,
      tenureMonths: 0,
    };

    await submitExcludedAssessment(mockDb, args);

    expect(mockTransaction.update).toHaveBeenCalledWith(
      mockEmployeeRef,
      expect.objectContaining({
        latestAssessmentId: 'assessment-001',
        latestIsme: null,
        latestExcludedReason: 'insufficient_tenure',
      })
    );
  });

  it('should not write company stats doc', async () => {
    const tokenSnap = {
      data: () => ({
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
      }),
    };

    // get returns tokenSnap for both tokenRef and employeeRef reads;
    // employeeSnap.data() returns { status, expiresAt } — no latestAssessmentId.
    mockTransaction.get.mockResolvedValue(tokenSnap);

    const args = {
      tokenValue: 'token-abc123',
      companyId: 'company-001',
      employeeId: 'employee-001',
      role: 'operational' as const,
      tenureMonths: 2,
    };

    await submitExcludedAssessment(mockDb, args);

    // T1: submitExcludedAssessment now updates counters.employeesCompleted on the
    // company ref (first-completion guard). What it must NOT do is write a `stats`
    // field (that path is only for submitAssessment). Assert no stats write occurs.
    const statsWriteCalls = mockTransaction.update.mock.calls.filter(
      (call: readonly unknown[]) => call[0] === mockCompanyRef && 'stats' in (call[1] as object)
    );
    expect(statsWriteCalls.length).toBe(0);
  });

  it('should write audit record with assessment.excluded action', async () => {
    const tokenSnap = {
      data: () => ({
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
      }),
    };

    mockTransaction.get.mockResolvedValue(tokenSnap);

    const args = {
      tokenValue: 'token-abc123',
      companyId: 'company-001',
      employeeId: 'employee-001',
      role: 'executive' as const,
      tenureMonths: 2,
    };

    await submitExcludedAssessment(mockDb, args);

    expect(mockTransaction.set).toHaveBeenCalledWith(
      mockAuditRef,
      expect.objectContaining({
        action: 'assessment.excluded',
        actorUid: 'employee-001',
        meta: expect.objectContaining({
          tokenValue: 'token-abc123',
          assessmentId: 'assessment-001',
          role: 'executive',
          excludedReason: 'insufficient_tenure',
          tenureMonths: 2,
        }),
      })
    );
  });

  it('should throw error if token is already completed', async () => {
    const tokenSnap = {
      data: () => ({
        status: 'completed',
        expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
      }),
    };

    mockTransaction.get.mockResolvedValue(tokenSnap);

    const args = {
      tokenValue: 'token-abc123',
      companyId: 'company-001',
      employeeId: 'employee-001',
      role: 'operational' as const,
      tenureMonths: 1,
    };

    await expect(submitExcludedAssessment(mockDb, args)).rejects.toThrow();
  });

  it('should throw error if token is expired', async () => {
    const tokenSnap = {
      data: () => ({
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() - 1000), // expired
      }),
    };

    mockTransaction.get.mockResolvedValue(tokenSnap);

    const args = {
      tokenValue: 'token-abc123',
      companyId: 'company-001',
      employeeId: 'employee-001',
      role: 'middleManagement' as const,
      tenureMonths: 2,
    };

    await expect(submitExcludedAssessment(mockDb, args)).rejects.toThrow();
  });

  it('should remove activeToken from employee', async () => {
    const tokenSnap = {
      data: () => ({
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
      }),
    };

    mockTransaction.get.mockResolvedValue(tokenSnap);

    const args = {
      tokenValue: 'token-abc123',
      companyId: 'company-001',
      employeeId: 'employee-001',
      role: 'operational' as const,
      tenureMonths: 2,
    };

    await submitExcludedAssessment(mockDb, args);

    expect(mockTransaction.update).toHaveBeenCalledWith(
      mockEmployeeRef,
      expect.objectContaining({
        activeToken: FieldValue.delete(),
      })
    );
  });
});
