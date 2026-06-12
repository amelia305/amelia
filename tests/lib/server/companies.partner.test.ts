import { describe, it, expect, vi, beforeEach } from 'vitest';

import { computeCompletionPct, listCompaniesForPartner } from '$lib/server/companies';
import type { Firestore } from 'firebase-admin/firestore';

// ─── computeCompletionPct ─────────────────────────────────────────────────────

describe('computeCompletionPct', () => {
  it('returns null when active employees === 0', () => {
    expect(computeCompletionPct(0, 0)).toBeNull();
    expect(computeCompletionPct(5, 0)).toBeNull();
  });

  it('returns 0 when no employees are completed', () => {
    expect(computeCompletionPct(0, 5)).toBe(0);
  });

  it('returns 50 for (5, 10) — 5 completed out of 10 active', () => {
    expect(computeCompletionPct(5, 10)).toBe(50);
  });

  it('clamps to 100 when completed > active (e.g., archive non-completed)', () => {
    // Scenario: 5 active, 3 completed → archive 4 non-completed → 1 active, 3 completed
    // Raw formula: (3 / 1) * 100 = 300%, but clamped to 100
    expect(computeCompletionPct(5, 3)).toBe(100);
  });

  it('rounds correctly for fractional percentages', () => {
    expect(computeCompletionPct(1, 3)).toBe(33); // 33.33 rounds to 33
    expect(computeCompletionPct(2, 3)).toBe(67); // 66.67 rounds to 67
  });
});

// ─── listCompaniesForPartner ──────────────────────────────────────────────────

describe('listCompaniesForPartner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('filters by partnerUid and returns companies', async () => {
    const ownCompanyDoc = {
      id: 'company-1',
      data: () => ({
        name: 'Own Company',
        partnerUid: 'partner-1',
        companyAdminUid: 'admin-1',
        createdAt: { seconds: 1000 },
        createdBy: 'seed',
        stats: {
          weightedIsme: 75,
          byRole: {
            executive: { avgIsme: 80, count: 5 },
            middleManagement: { avgIsme: 70, count: 3 },
            operational: { avgIsme: 65, count: 2 },
          },
          updatedAt: { seconds: 1100 },
        },
        counters: {
          tokensCreated: 5,
          employeesActive: 10,
          employeesCompleted: 8,
          updatedAt: { seconds: 1100 },
        },
      }),
    };

    const querySnap = {
      docs: [ownCompanyDoc],
    };

    const db = {
      collection: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnThis(),
        get: vi.fn().mockResolvedValue(querySnap),
      }),
    } as unknown as Firestore;

    const result = await listCompaniesForPartner(db, 'partner-1');

    // Should include the company matching partner-1
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('company-1');
    expect(result[0].name).toBe('Own Company');
    expect(db.collection).toHaveBeenCalledWith('companies');
    const whereCall = (db.collection as any).mock.results[0].value.where;
    expect(whereCall).toHaveBeenCalledWith('partnerUid', '==', 'partner-1');
  });

  it('returns empty array when no companies match partnerUid', async () => {
    const querySnap = { docs: [] };

    const db = {
      collection: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnThis(),
        get: vi.fn().mockResolvedValue(querySnap),
      }),
    } as unknown as Firestore;

    const result = await listCompaniesForPartner(db, 'partner-no-companies');

    expect(result).toEqual([]);
  });

  it('maps company docs to PartnerPortfolioRow with counters', async () => {
    const companyDoc = {
      id: 'company-1',
      data: () => ({
        name: 'Test Company',
        partnerUid: 'partner-1',
        companyAdminUid: 'admin-1',
        createdAt: { seconds: 1000 },
        createdBy: 'seed',
        stats: {
          weightedIsme: 80,
          byRole: {
            executive: { avgIsme: 80, count: 10 },
            middleManagement: { avgIsme: 80, count: 10 },
            operational: { avgIsme: 80, count: 0 },
          },
          updatedAt: { seconds: 1100 },
        },
        counters: {
          tokensCreated: 10,
          employeesActive: 20,
          employeesCompleted: 15,
          updatedAt: { seconds: 1100 },
        },
      }),
    };

    const querySnap = { docs: [companyDoc] };

    const db = {
      collection: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnThis(),
        get: vi.fn().mockResolvedValue(querySnap),
      }),
    } as unknown as Firestore;

    const result = await listCompaniesForPartner(db, 'partner-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      id: 'company-1',
      name: 'Test Company',
      companyAdminUid: 'admin-1',
      weightedIsme: 80,
      tokensCreated: 10,
      employeesActive: 20,
      employeesCompleted: 15,
      completionPct: 75, // (15 / 20) * 100 = 75
    });
  });

  it('defaults counters to zero when absent from company doc', async () => {
    const companyDoc = {
      id: 'company-1',
      data: () => ({
        name: 'Old Company',
        partnerUid: 'partner-1',
        companyAdminUid: 'admin-1',
        createdAt: { seconds: 1000 },
        createdBy: 'seed',
        // No counters field (pre-backfill)
        stats: {
          weightedIsme: 70,
          byRole: {
            executive: { avgIsme: 70, count: 5 },
            middleManagement: { avgIsme: 70, count: 3 },
            operational: { avgIsme: 70, count: 2 },
          },
          updatedAt: { seconds: 1100 },
        },
      }),
    };

    const querySnap = { docs: [companyDoc] };

    const db = {
      collection: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnThis(),
        get: vi.fn().mockResolvedValue(querySnap),
      }),
    } as unknown as Firestore;

    const result = await listCompaniesForPartner(db, 'partner-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(
      expect.objectContaining({
        tokensCreated: 0,
        employeesActive: 0,
        employeesCompleted: 0,
        completionPct: null, // active = 0, so pct is null
      })
    );
  });

  it('returns null for weightedIsme when stats are absent', async () => {
    const companyDoc = {
      id: 'company-1',
      data: () => ({
        name: 'New Company',
        partnerUid: 'partner-1',
        companyAdminUid: 'admin-1',
        createdAt: { seconds: 1000 },
        createdBy: 'seed',
        // No stats field
        counters: {
          tokensCreated: 2,
          employeesActive: 5,
          employeesCompleted: 1,
          updatedAt: { seconds: 1100 },
        },
      }),
    };

    const querySnap = { docs: [companyDoc] };

    const db = {
      collection: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnThis(),
        get: vi.fn().mockResolvedValue(querySnap),
      }),
    } as unknown as Firestore;

    const result = await listCompaniesForPartner(db, 'partner-1');

    expect(result).toHaveLength(1);
    expect(result[0].weightedIsme).toBeNull();
  });
});
