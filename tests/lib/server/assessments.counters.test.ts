import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Hoist MockTimestamp ───────────────────────────────────────────────────────
const { MockTimestamp } = vi.hoisted(() => {
  class MockTimestamp {
    private ms: number;
    constructor(ms: number) { this.ms = ms; }
    toMillis() { return this.ms; }
    toDate() { return new Date(this.ms); }
    static now() { return new MockTimestamp(Date.now()); }
    static fromMillis(ms: number) { return new MockTimestamp(ms); }
  }
  return { MockTimestamp };
});

vi.mock('firebase-admin/firestore', () => ({
  Timestamp: MockTimestamp,
  FieldValue: {
    increment: vi.fn((n: number) => ({ _type: 'increment', _value: n })),
    delete: vi.fn(() => ({ _type: 'delete' })),
  },
}));

import { submitAssessment, submitExcludedAssessment } from '$lib/server/assessments';
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeAssessmentFirestore(opts: {
  tokenExists?: boolean;
  tokenStatus?: string;
  employeeHasLatestAssessmentId?: boolean;
  companyStats?: Record<string, unknown>;
}) {
  const companyDocRef = {
    update: vi.fn().mockResolvedValue(undefined),
  };

  const tokenDocRef = {
    get: vi.fn().mockResolvedValue({
      exists: opts.tokenExists ?? true,
      data: () => ({
        companyId: 'cmp-1',
        employeeId: 'emp-1',
        role: 'executive',
        status: opts.tokenStatus ?? 'pending',
        createdAt: { seconds: 1000 },
        expiresAt: { seconds: Date.now() / 1000 + 86400 },
      }),
    }),
    update: vi.fn().mockResolvedValue(undefined),
  };

  const employeeDocRef = {
    get: vi.fn().mockResolvedValue({
      exists: true,
      data: () => ({
        name: 'Juan',
        email: 'juan@co.com',
        role: 'executive',
        nationalId: '123',
        createdAt: { seconds: 1000 },
        createdBy: 'admin',
        ...(opts.employeeHasLatestAssessmentId
          ? { latestAssessmentId: 'prev-assessment-1' }
          : {}),
      }),
    }),
    update: vi.fn().mockResolvedValue(undefined),
  };

  const assessmentDocRef = {
    id: 'new-assessment-id',
    set: vi.fn().mockResolvedValue(undefined),
  };

  const auditDocRef = {
    set: vi.fn().mockResolvedValue(undefined),
  };

  const assessmentCol = {
    doc: vi.fn().mockReturnValue(assessmentDocRef),
  };

  const auditCol = {
    doc: vi.fn().mockReturnValue(auditDocRef),
  };

  const db = {
    collection: vi.fn((name: string) => {
      if (name === 'tokens') {
        return {
          doc: vi.fn().mockReturnValue(tokenDocRef),
        };
      }
      // companies/{id}
      return {
        doc: vi.fn().mockReturnValue({
          collection: vi.fn((sub: string) => {
            if (sub === 'assessments') return assessmentCol;
            if (sub === 'audit') return auditCol;
            return { doc: vi.fn().mockReturnValue(employeeDocRef) };
          }),
          update: vi.fn().mockImplementation((v) => {
            companyDocRef.update(v);
            return Promise.resolve(undefined);
          }),
          get: vi.fn().mockResolvedValue({
            exists: true,
            data: () => ({
              name: 'Test Company',
              partnerUid: 'partner-1',
              companyAdminUid: 'admin-1',
              createdAt: { seconds: 1000 },
              createdBy: 'seed',
              ...(opts.companyStats ? { stats: opts.companyStats } : {}),
            }),
          }),
        }),
      };
    }),
    runTransaction: vi.fn(async (cb: (t: unknown) => Promise<unknown>) => {
      const tx = {
        get: (ref: { get: () => Promise<unknown> }) => ref.get(),
        set: (ref: { set: (v: unknown) => unknown }, v: unknown) => ref.set(v),
        update: (ref: { update: (v: unknown) => unknown }, v: unknown) => ref.update(v),
      };
      return cb(tx);
    }),
  } as unknown as Firestore;

  return { db, companyDocRef, assessmentDocRef, employeeDocRef, tokenDocRef };
}

// ─── submitAssessment (counter tests) ───────────────────────────────────────

describe('submitAssessment - counters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('increments counters.employeesCompleted on first completion (no prior latestAssessmentId)', async () => {
    const { db, companyDocRef } = makeAssessmentFirestore({
      tokenStatus: 'pending',
      employeeHasLatestAssessmentId: false, // First completion
    });

    const result = await submitAssessment(db, {
      tokenValue: 'tok-1',
      companyId: 'cmp-1',
      employeeId: 'emp-1',
      role: 'executive',
      answers: [
        { questionId: 'q1', value: 1 },
        { questionId: 'q2', value: 2 },
        { questionId: 'q3', value: 3 },
      ],
    });

    expect(result.assessmentId).toBe('new-assessment-id');

    // Verify company counter update includes employeesCompleted increment
    expect(companyDocRef.update).toHaveBeenCalledWith(
      expect.objectContaining({
        'counters.employeesCompleted': FieldValue.increment(1),
        'counters.updatedAt': expect.any(Object),
        stats: expect.any(Object),
      })
    );
  });

  it('does not increment counters.employeesCompleted on re-assessment (has prior latestAssessmentId)', async () => {
    const { db, companyDocRef } = makeAssessmentFirestore({
      tokenStatus: 'pending',
      employeeHasLatestAssessmentId: true, // Re-assessment
    });

    const result = await submitAssessment(db, {
      tokenValue: 'tok-1',
      companyId: 'cmp-1',
      employeeId: 'emp-1',
      role: 'executive',
      answers: [
        { questionId: 'q1', value: 1 },
        { questionId: 'q2', value: 2 },
        { questionId: 'q3', value: 3 },
      ],
    });

    expect(result.assessmentId).toBe('new-assessment-id');

    // Verify company update does NOT include counters.employeesCompleted
    const updateCalls = (companyDocRef.update as any).mock.calls;
    expect(updateCalls.length).toBeGreaterThan(0);
    const lastCall = updateCalls[updateCalls.length - 1][0];
    expect(lastCall).not.toHaveProperty('counters.employeesCompleted');
  });
});

// ─── submitExcludedAssessment (counter tests) ──────────────────────────────

describe('submitExcludedAssessment - counters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('increments counters.employeesCompleted on first exclusion (no prior latestAssessmentId)', async () => {
    const { db, companyDocRef } = makeAssessmentFirestore({
      tokenStatus: 'pending',
      employeeHasLatestAssessmentId: false, // First completion via exclusion
    });

    const result = await submitExcludedAssessment(db, {
      tokenValue: 'tok-1',
      companyId: 'cmp-1',
      employeeId: 'emp-1',
      role: 'executive',
      tenureMonths: 6,
    });

    expect(result.assessmentId).toBe('new-assessment-id');

    // Verify company counter update includes employeesCompleted increment
    expect(companyDocRef.update).toHaveBeenCalledWith(
      expect.objectContaining({
        'counters.employeesCompleted': FieldValue.increment(1),
        'counters.updatedAt': expect.any(Object),
      })
    );
  });

  it('does not increment counters.employeesCompleted on re-exclusion (has prior latestAssessmentId)', async () => {
    const { db, companyDocRef } = makeAssessmentFirestore({
      tokenStatus: 'pending',
      employeeHasLatestAssessmentId: true, // Already has a completed/excluded assessment
    });

    const result = await submitExcludedAssessment(db, {
      tokenValue: 'tok-1',
      companyId: 'cmp-1',
      employeeId: 'emp-1',
      role: 'executive',
      tenureMonths: 6,
    });

    expect(result.assessmentId).toBe('new-assessment-id');

    // Verify company update does NOT include counters.employeesCompleted
    const updateCalls = (companyDocRef.update as any).mock.calls;
    const updateCall = updateCalls.find(
      (call: any[]) =>
        call[0]['counters.employeesCompleted'] !== undefined ||
        call[0]['counters.updatedAt'] !== undefined
    );
    expect(updateCall).toBeUndefined();
  });
});
