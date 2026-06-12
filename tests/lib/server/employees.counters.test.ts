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

import { createEmployee, archiveEmployee } from '$lib/server/employees';
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeCreateEmployeeFirestore() {
  const employeesColDocRef = {
    id: 'new-emp-123',
    set: vi.fn().mockResolvedValue(undefined),
  };
  const auditColDocRef = {
    id: 'audit-1',
    set: vi.fn().mockResolvedValue(undefined),
  };
  const employeesCol = {
    doc: vi.fn().mockReturnValue(employeesColDocRef),
  };
  const auditCol = {
    doc: vi.fn().mockReturnValue(auditColDocRef),
  };
  const companyDocRef = {
    collection: vi.fn((name: string) => (name === 'audit' ? auditCol : employeesCol)),
    update: vi.fn().mockResolvedValue(undefined),
  };
  const tx = {
    get: (ref: { get: () => Promise<unknown> }) => ref.get(),
    set: (ref: { set: (v: unknown) => unknown }, v: unknown) => ref.set(v),
    update: (ref: { update: (v: unknown) => unknown }, v: unknown) => ref.update(v),
  };
  const db = {
    collection: vi.fn().mockReturnValue({ doc: vi.fn().mockReturnValue(companyDocRef) }),
    runTransaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  } as unknown as Firestore;

  return { db, companyDocRef, employeesColDocRef };
}

function makeArchiveEmployeeFirestore(employeeData: Record<string, unknown>) {
  const snap = { id: 'emp-1', exists: true, data: () => employeeData };
  const auditDocRef = {
    id: 'audit-1',
    set: vi.fn().mockResolvedValue(undefined),
  };
  const employeeDocRef = {
    update: vi.fn().mockResolvedValue(undefined),
  };
  const auditCol = {
    doc: vi.fn().mockReturnValue(auditDocRef),
  };
  const employeesCol = {
    doc: vi.fn().mockReturnValue(employeeDocRef),
  };
  const companyDocRef = {
    collection: vi.fn((name: string) => (name === 'audit' ? auditCol : employeesCol)),
    update: vi.fn().mockResolvedValue(undefined),
  };
  const tx = {
    get: () => Promise.resolve(snap),
    set: (ref: { set: (v: unknown) => unknown }, v: unknown) => ref.set(v),
    update: (ref: { update: (v: unknown) => unknown }, v: unknown) => ref.update(v),
  };
  const db = {
    collection: vi.fn().mockReturnValue({ doc: vi.fn().mockReturnValue(companyDocRef) }),
    runTransaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  } as unknown as Firestore;

  return { db, companyDocRef, employeeDocRef, auditDocRef };
}

// ─── createEmployee (counter test) ───────────────────────────────────────────

describe('createEmployee - counters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('increments counters.employeesActive on company doc', async () => {
    const { db, companyDocRef } = makeCreateEmployeeFirestore();

    const validInput = {
      name: 'Test',
      email: 'test@co.com',
      role: 'executive',
      nationalId: '12345678',
    };

    const result = await createEmployee(db, validInput, 'cmp-1', 'actor-uid');

    expect(result.id).toBe('new-emp-123');

    // Verify company counter update
    expect(companyDocRef.update).toHaveBeenCalledWith(
      expect.objectContaining({
        'counters.employeesActive': FieldValue.increment(1),
        'counters.updatedAt': expect.any(Object), // Timestamp
      })
    );
  });
});

// ─── archiveEmployee (counter tests) ──────────────────────────────────────────

describe('archiveEmployee - counters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('decrements counters.employeesActive when employee has no latestAssessmentId', async () => {
    const { db, companyDocRef } = makeArchiveEmployeeFirestore({
      name: 'Juan',
      email: 'juan@co.com',
      role: 'executive',
      nationalId: '123',
      createdAt: {},
      createdBy: 'admin',
      // No latestAssessmentId
    });

    await archiveEmployee(db, 'emp-1', 'cmp-1', 'actor-uid');

    // Should decrement only employeesActive
    expect(companyDocRef.update).toHaveBeenCalledWith({
      'counters.employeesActive': FieldValue.increment(-1),
      'counters.updatedAt': expect.any(Object),
    });
  });

  it('decrements both counters.employeesActive and counters.employeesCompleted when employee has latestAssessmentId', async () => {
    const { db, companyDocRef } = makeArchiveEmployeeFirestore({
      name: 'Juan',
      email: 'juan@co.com',
      role: 'executive',
      nationalId: '123',
      createdAt: {},
      createdBy: 'admin',
      latestAssessmentId: 'assessment-1', // Has completed assessment
    });

    await archiveEmployee(db, 'emp-1', 'cmp-1', 'actor-uid');

    // Should decrement both
    expect(companyDocRef.update).toHaveBeenCalledWith(
      expect.objectContaining({
        'counters.employeesActive': FieldValue.increment(-1),
        'counters.employeesCompleted': FieldValue.increment(-1),
        'counters.updatedAt': expect.any(Object),
      })
    );
  });
});
