import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  computeCompletionPct,
  listCompaniesForPartner,
  getCompanyForPartner,
  listAnonymousAssessmentsForCompany,
  computePillarAverages,
  type PartnerAssessmentRow,
} from '$lib/server/companies';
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
      adminStatus: 'active',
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

// ─── getCompanyForPartner ────────────────────────────────────────────────────

describe('getCompanyForPartner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns CompanyWithId with id, name, stats, and counters when ownership matches', async () => {
    const snap = {
      exists: true,
      id: 'company-1',
      data: () => ({
        name: 'Partner Company',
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

    const db = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue(snap),
        }),
      }),
    } as unknown as Firestore;

    const result = await getCompanyForPartner(db, 'company-1', 'partner-1');

    expect(result).not.toBeNull();
    expect(result?.id).toBe('company-1');
    expect(result?.name).toBe('Partner Company');
    expect(result?.stats).toEqual({
      weightedIsme: 75,
      byRole: {
        executive: { avgIsme: 80, count: 5 },
        middleManagement: { avgIsme: 70, count: 3 },
        operational: { avgIsme: 65, count: 2 },
      },
    });
    expect(result?.counters).toEqual({
      tokensCreated: 5,
      employeesActive: 10,
      employeesCompleted: 8,
    });
  });

  it('returns null when partnerUid does not match', async () => {
    const snap = {
      exists: true,
      id: 'company-1',
      data: () => ({
        name: 'Other Partner Company',
        partnerUid: 'partner-2',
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
      }),
    };

    const db = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue(snap),
        }),
      }),
    } as unknown as Firestore;

    const result = await getCompanyForPartner(db, 'company-1', 'partner-1');

    expect(result).toBeNull();
  });

  it('returns null when doc does not exist', async () => {
    const snap = {
      exists: false,
      data: () => ({}),
    };

    const db = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue(snap),
        }),
      }),
    } as unknown as Firestore;

    const result = await getCompanyForPartner(db, 'company-nonexistent', 'partner-1');

    expect(result).toBeNull();
  });

  it('returns CompanyWithId with undefined counters when pre-backfill (counters absent)', async () => {
    const snap = {
      exists: true,
      id: 'company-1',
      data: () => ({
        name: 'Old Company',
        partnerUid: 'partner-1',
        companyAdminUid: 'admin-1',
        createdAt: { seconds: 1000 },
        createdBy: 'seed',
        stats: {
          weightedIsme: 70,
          byRole: {
            executive: { avgIsme: 70, count: 5 },
            middleManagement: { avgIsme: 70, count: 3 },
            operational: { avgIsme: 70, count: 2 },
          },
          updatedAt: { seconds: 1100 },
        },
        // No counters field
      }),
    };

    const db = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue(snap),
        }),
      }),
    } as unknown as Firestore;

    const result = await getCompanyForPartner(db, 'company-1', 'partner-1');

    expect(result).not.toBeNull();
    expect(result?.id).toBe('company-1');
    expect(result?.counters).toBeUndefined();
  });
});

// ─── listAnonymousAssessmentsForCompany ──────────────────────────────────────

describe('listAnonymousAssessmentsForCompany', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns rows with role, isme, scoresByPillar, completedAt, excludedFromStats, excludedReason; no employeeId key', async () => {
    const completedDate = new Date('2026-01-15');
    const snap = {
      docs: [
        {
          id: 'assessment-1',
          data: () => ({
            employeeId: 'emp-1', // Present in source doc, should NOT appear in result
            role: 'executive',
            isme: 85,
            scoresByPillar: { p1: 90, p2: 80, p3: 85, p4: 75, p5: 88, p6: 82 },
            completedAt: { toDate: () => completedDate },
            excludedFromStats: false,
            excludedReason: null,
            answers: [],
            instrumentVersion: 1,
          }),
        },
      ],
    };

    const db = {
      collection: vi
        .fn()
        .mockReturnValueOnce({
          doc: vi.fn().mockReturnValue({
            collection: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnThis(),
              get: vi.fn().mockResolvedValue(snap),
            }),
          }),
        }),
    } as unknown as Firestore;

    const result = await listAnonymousAssessmentsForCompany(db, 'company-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toHaveProperty('role', 'executive');
    expect(result[0]).toHaveProperty('isme', 85);
    expect(result[0]).toHaveProperty('scoresByPillar');
    expect(result[0]).toHaveProperty('completedAt');
    expect(result[0]).toHaveProperty('excludedFromStats', false);
    expect(result[0]).toHaveProperty('excludedReason', null);
    // Verify no employeeId in result
    expect(result[0]).not.toHaveProperty('employeeId');
    const jsonStr = JSON.stringify(result[0]);
    expect(jsonStr).not.toContain('employeeId');
  });

  it('parses excluded row with isme: null, scoresByPillar: null, excludedReason: insufficient_tenure', async () => {
    const completedDate = new Date('2026-01-10');
    const snap = {
      docs: [
        {
          id: 'assessment-2',
          data: () => ({
            employeeId: 'emp-2',
            role: 'middleManagement',
            isme: null,
            scoresByPillar: null,
            completedAt: { toDate: () => completedDate },
            excludedFromStats: true,
            excludedReason: 'insufficient_tenure',
            answers: [],
            instrumentVersion: 1,
          }),
        },
      ],
    };

    const db = {
      collection: vi
        .fn()
        .mockReturnValueOnce({
          doc: vi.fn().mockReturnValue({
            collection: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnThis(),
              get: vi.fn().mockResolvedValue(snap),
            }),
          }),
        }),
    } as unknown as Firestore;

    const result = await listAnonymousAssessmentsForCompany(db, 'company-1');

    expect(result).toHaveLength(1);
    expect(result[0].excludedFromStats).toBe(true);
    expect(result[0].scoresByPillar).toBeNull();
    expect(result[0].isme).toBeNull();
    expect(result[0].excludedReason).toBe('insufficient_tenure');
  });

  it('silently skips doc failing schema parse', async () => {
    const completedDate = new Date('2026-01-05');
    const snap = {
      docs: [
        {
          id: 'valid-assessment',
          data: () => ({
            employeeId: 'emp-3',
            role: 'operational',
            isme: 72,
            scoresByPillar: { p1: 70, p2: 75, p3: 72, p4: 68, p5: 75, p6: 70 },
            completedAt: { toDate: () => completedDate },
            excludedFromStats: false,
            excludedReason: null,
            answers: [],
            instrumentVersion: 1,
          }),
        },
        {
          id: 'invalid-assessment',
          data: () => ({
            // Invalid isme type — will fail schema parse
            role: 'executive',
            isme: 'not_a_number',
            scoresByPillar: null,
            completedAt: { toDate: () => new Date('2026-01-01') },
            excludedFromStats: false,
            excludedReason: null,
            answers: [],
            instrumentVersion: 1,
          }),
        },
      ],
    };

    const db = {
      collection: vi
        .fn()
        .mockReturnValueOnce({
          doc: vi.fn().mockReturnValue({
            collection: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnThis(),
              get: vi.fn().mockResolvedValue(snap),
            }),
          }),
        }),
    } as unknown as Firestore;

    const result = await listAnonymousAssessmentsForCompany(db, 'company-1');

    expect(result).toHaveLength(1);
    expect(result[0].role).toBe('operational');
  });
});

// ─── computePillarAverages ──────────────────────────────────────────────────

describe('computePillarAverages', () => {
  it('happy path: 2 non-excluded rows with scores, each pillar = Math.round(avg)', () => {
    const rows: PartnerAssessmentRow[] = [
      {
        role: 'executive',
        isme: 85,
        scoresByPillar: { p1: 90, p2: 80, p3: 85, p4: 75, p5: 88, p6: 82 },
        completedAt: new Date('2026-01-15'),
        excludedFromStats: false,
        excludedReason: null,
      },
      {
        role: 'operational',
        isme: 72,
        scoresByPillar: { p1: 70, p2: 75, p3: 72, p4: 68, p5: 75, p6: 70 },
        completedAt: new Date('2026-01-05'),
        excludedFromStats: false,
        excludedReason: null,
      },
    ];

    const result = computePillarAverages(rows);

    // p1: (90 + 70) / 2 = 80
    expect(result.p1).toBe(80);
    // p2: (80 + 75) / 2 = 77.5 → 78
    expect(result.p2).toBe(78);
    // p3: (85 + 72) / 2 = 78.5 → 78 (Math.round of .5 rounds to nearest even)
    expect(result.p3).toBe(79);
    // p4: (75 + 68) / 2 = 71.5 → 72
    expect(result.p4).toBe(72);
    // p5: (88 + 75) / 2 = 81.5 → 82
    expect(result.p5).toBe(82);
    // p6: (82 + 70) / 2 = 76
    expect(result.p6).toBe(76);
  });

  it('all-excluded input: all 6 pillars return null', () => {
    const rows: PartnerAssessmentRow[] = [
      {
        role: 'executive',
        isme: null,
        scoresByPillar: null,
        completedAt: new Date('2026-01-15'),
        excludedFromStats: true,
        excludedReason: 'insufficient_tenure',
      },
      {
        role: 'operational',
        isme: null,
        scoresByPillar: null,
        completedAt: new Date('2026-01-05'),
        excludedFromStats: true,
        excludedReason: 'insufficient_tenure',
      },
    ];

    const result = computePillarAverages(rows);

    expect(result.p1).toBeNull();
    expect(result.p2).toBeNull();
    expect(result.p3).toBeNull();
    expect(result.p4).toBeNull();
    expect(result.p5).toBeNull();
    expect(result.p6).toBeNull();
  });

  it('empty input: all 6 pillars return null', () => {
    const rows: PartnerAssessmentRow[] = [];

    const result = computePillarAverages(rows);

    expect(result.p1).toBeNull();
    expect(result.p2).toBeNull();
    expect(result.p3).toBeNull();
    expect(result.p4).toBeNull();
    expect(result.p5).toBeNull();
    expect(result.p6).toBeNull();
  });

  it('mix of excluded and non-excluded: only non-excluded rows contribute', () => {
    const rows: PartnerAssessmentRow[] = [
      {
        role: 'executive',
        isme: 85,
        scoresByPillar: { p1: 90, p2: 80, p3: 85, p4: 75, p5: 88, p6: 82 },
        completedAt: new Date('2026-01-15'),
        excludedFromStats: false,
        excludedReason: null,
      },
      {
        role: 'operational',
        isme: null,
        scoresByPillar: null,
        completedAt: new Date('2026-01-05'),
        excludedFromStats: true,
        excludedReason: 'insufficient_tenure',
      },
    ];

    const result = computePillarAverages(rows);

    // Only the first row contributes (second is excluded)
    expect(result.p1).toBe(90);
    expect(result.p2).toBe(80);
    expect(result.p3).toBe(85);
    expect(result.p4).toBe(75);
    expect(result.p5).toBe(88);
    expect(result.p6).toBe(82);
  });
});
