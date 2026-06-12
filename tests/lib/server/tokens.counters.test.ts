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

// ─── Mock env ─────────────────────────────────────────────────────────────────
vi.mock('$env/static/private', () => ({
  TOKEN_EXPIRY_DAYS: '30',
}));

// ─── Mock nanoid ──────────────────────────────────────────────────────────────
vi.mock('nanoid', () => ({
  nanoid: vi.fn(() => 'generated-token-value'),
}));

import { createTokenForEmployee } from '$lib/server/tokens';
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeEmployeeDoc(exists: boolean, data: Record<string, unknown> | null) {
  return { exists, data: () => data };
}

function makeTokenDoc(exists: boolean, data: Record<string, unknown> | null) {
  return { exists, data: () => data };
}

/**
 * Builds a Firestore mock that handles:
 * - companies/{companyId}/employees/{employeeId}
 * - tokens/{tokenValue}
 * - company doc update for counters
 */
function makeCounterFirestore(opts: {
  employeeSnap?: ReturnType<typeof makeEmployeeDoc>;
  tokenSnap?: ReturnType<typeof makeTokenDoc>;
}) {
  const companyDocRef = {
    update: vi.fn().mockResolvedValue(undefined),
  };

  const tokenDocRef = {
    get: vi.fn().mockResolvedValue(opts.tokenSnap ?? makeTokenDoc(false, null)),
    set: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    id: 'generated-token-value',
  };

  const employeeDocRef = {
    get: vi.fn().mockResolvedValue(opts.employeeSnap ?? makeEmployeeDoc(false, null)),
    update: vi.fn().mockResolvedValue(undefined),
  };

  const auditDocRef = {
    set: vi.fn().mockResolvedValue(undefined),
  };

  const db = {
    collection: vi.fn((name: string) => {
      if (name === 'tokens') {
        return {
          doc: vi.fn().mockReturnValue(tokenDocRef),
          where: vi.fn().mockReturnThis(),
          orderBy: vi.fn().mockReturnThis(),
          get: vi.fn().mockResolvedValue({ docs: [] }),
        };
      }
      // companies/{id}.collection('employees'|'audit') or companies/{id} for update
      return {
        doc: vi.fn().mockReturnValue({
          collection: vi.fn((sub: string) => {
            if (sub === 'audit') return { doc: vi.fn().mockReturnValue(auditDocRef) };
            return { doc: vi.fn().mockReturnValue(employeeDocRef) };
          }),
          update: vi.fn().mockImplementation((v) => {
            companyDocRef.update(v);
            return Promise.resolve(undefined);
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

  return { db, companyDocRef, tokenDocRef, employeeDocRef };
}

// ─── createTokenForEmployee (counter tests) ───────────────────────────────────

describe('createTokenForEmployee - counters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('increments counters.tokensCreated and updates counters.updatedAt on company doc', async () => {
    const { db, companyDocRef } = makeCounterFirestore({
      employeeSnap: makeEmployeeDoc(true, {
        name: 'Juan',
        email: 'juan@co.com',
        role: 'executive',
        nationalId: '123',
        birthDate: '1990-01-01',
        gender: 'M',
        tenureMonths: 12,
        createdAt: {},
        createdBy: 'admin',
      }),
      tokenSnap: makeTokenDoc(false, null),
    });

    const result = await createTokenForEmployee(db, {
      actorUid: 'actor-uid',
      companyId: 'cmp-1',
      employeeId: 'emp-1',
    });

    expect(result.ok).toBe(true);

    // Verify that companyDocRef.update was called with counter increments
    expect(companyDocRef.update).toHaveBeenCalledWith(
      expect.objectContaining({
        'counters.tokensCreated': FieldValue.increment(1),
        'counters.updatedAt': expect.any(Object), // Timestamp
      })
    );
  });
});
