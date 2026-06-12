import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PartnerAssessmentRow } from '$lib/server/companies';

vi.mock('$lib/server/firebase', () => ({
  adminDb: {},
}));

vi.mock('$lib/server/companies', () => ({
  getCompanyForPartner: vi.fn(),
  listAnonymousAssessmentsForCompany: vi.fn(),
  computePillarAverages: vi.fn(),
}));

import { load } from '../../../src/routes/(app)/empresas/[companyId]/+page.server';
import { getCompanyForPartner, listAnonymousAssessmentsForCompany, computePillarAverages } from '$lib/server/companies';

describe('empresa-detail.server.load', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 403 when user.role is not socio', async () => {
    const mockLocals = {
      user: {
        uid: 'user-1',
        role: 'adminEmpresa' as const,
      },
    };

    const mockParams = { companyId: 'company-1' };

    let thrownError: any;
    try {
      await load({
        locals: mockLocals,
        params: mockParams,
      } as any);
    } catch (e) {
      thrownError = e;
    }

    expect(thrownError?.status).toBe(403);
    expect(thrownError?.body?.message).toBe('Acceso denegado');
  });

  it('returns 404 when getCompanyForPartner resolves to null', async () => {
    const mockLocals = {
      user: {
        uid: 'user-1',
        role: 'socio' as const,
      },
    };

    const mockParams = { companyId: 'company-1' };

    vi.mocked(getCompanyForPartner).mockResolvedValueOnce(null);

    let thrownError: any;
    try {
      await load({
        locals: mockLocals,
        params: mockParams,
      } as any);
    } catch (e) {
      thrownError = e;
    }

    expect(thrownError?.status).toBe(404);
    expect(thrownError?.body?.message).toBe('Empresa no encontrada');
  });

  it('returns correct LoadResult shape when ownership matches', async () => {
    const mockCompany = {
      id: 'company-1',
      name: 'Test Company',
      companyAdminUid: 'admin-1',
      partnerUid: 'partner-1',
      stats: {
        weightedIsme: 75,
        byRole: {
          executive: { avgIsme: 80, count: 5 },
          middleManagement: { avgIsme: 70, count: 3 },
          operational: { avgIsme: 65, count: 2 },
        },
      },
      counters: {
        tokensCreated: 5,
        employeesActive: 10,
        employeesCompleted: 8,
      },
    };

    const mockRows = [
      {
        role: 'executive' as const,
        isme: 85,
        scoresByPillar: { p1: 90, p2: 80, p3: 85, p4: 75, p5: 88, p6: 82 },
        completedAt: new Date('2026-01-15'),
        excludedFromStats: false,
        excludedReason: null,
      },
      {
        role: 'operational' as const,
        isme: 72,
        scoresByPillar: { p1: 70, p2: 75, p3: 72, p4: 68, p5: 75, p6: 70 },
        completedAt: new Date('2026-01-05'),
        excludedFromStats: false,
        excludedReason: null,
      },
    ];

    const mockPillarAverages = {
      p1: 80,
      p2: 78,
      p3: 79,
      p4: 72,
      p5: 82,
      p6: 76,
    };

    vi.mocked(getCompanyForPartner).mockResolvedValueOnce(mockCompany);
    vi.mocked(listAnonymousAssessmentsForCompany).mockResolvedValueOnce(mockRows);
    vi.mocked(computePillarAverages).mockReturnValueOnce(mockPillarAverages);

    const mockLocals = {
      user: {
        uid: 'partner-1',
        role: 'socio' as const,
      },
    };

    const mockParams = { companyId: 'company-1' };

    const result = await load({
      locals: mockLocals,
      params: mockParams,
    } as any);

    if (!result) throw new Error('load returned void');

    expect(result).toHaveProperty('company');
    expect(result).toHaveProperty('rows');
    expect(result).toHaveProperty('pillarAverages');
    expect(result).toHaveProperty('excludedCount');

    expect(result.company).toEqual(mockCompany);
    expect(result.rows).toEqual(mockRows);
    expect(result.pillarAverages).toEqual(mockPillarAverages);
    expect(result.excludedCount).toBe(0);
  });

  it('asserts no PII fields (employeeId, name, email, nationalId, birthDate, gender) in rows', async () => {
    const mockCompany = {
      id: 'company-1',
      name: 'Test Company',
      companyAdminUid: 'admin-1',
      partnerUid: 'partner-1',
      stats: {
        weightedIsme: 75,
        byRole: {
          executive: { avgIsme: 80, count: 5 },
          middleManagement: { avgIsme: 70, count: 3 },
          operational: { avgIsme: 65, count: 2 },
        },
      },
    };

    const mockRows = [
      {
        role: 'executive' as const,
        isme: 85,
        scoresByPillar: { p1: 90, p2: 80, p3: 85, p4: 75, p5: 88, p6: 82 },
        completedAt: new Date('2026-01-15'),
        excludedFromStats: false,
        excludedReason: null,
      },
    ];

    const mockPillarAverages = { p1: 90, p2: 80, p3: 85, p4: 75, p5: 88, p6: 82 };

    vi.mocked(getCompanyForPartner).mockResolvedValueOnce(mockCompany);
    vi.mocked(listAnonymousAssessmentsForCompany).mockResolvedValueOnce(mockRows);
    vi.mocked(computePillarAverages).mockReturnValueOnce(mockPillarAverages);

    const mockLocals = {
      user: {
        uid: 'partner-1',
        role: 'socio' as const,
      },
    };

    const mockParams = { companyId: 'company-1' };

    const result = await load({
      locals: mockLocals,
      params: mockParams,
    } as any);

    if (!result) throw new Error('load returned void');

    // Verify no PII fields in rows
    const jsonStr = JSON.stringify(result.rows);
    const forbiddenKeys = ['employeeId', 'name', 'email', 'nationalId', 'birthDate', 'gender'];

    for (const key of forbiddenKeys) {
      expect(jsonStr).not.toContain(`"${key}"`);
    }

    for (const row of result.rows) {
      expect(row).not.toHaveProperty('employeeId');
      expect(row).not.toHaveProperty('name');
      expect(row).not.toHaveProperty('email');
      expect(row).not.toHaveProperty('nationalId');
      expect(row).not.toHaveProperty('birthDate');
      expect(row).not.toHaveProperty('gender');
    }
  });

  it('excludedCount equals rows.filter(r => r.excludedFromStats).length', async () => {
    const mockCompany = {
      id: 'company-1',
      name: 'Test Company',
      companyAdminUid: 'admin-1',
      partnerUid: 'partner-1',
    };

    const mockRows: PartnerAssessmentRow[] = [
      {
        role: 'executive' as const,
        isme: 85,
        scoresByPillar: { p1: 90, p2: 80, p3: 85, p4: 75, p5: 88, p6: 82 },
        completedAt: new Date('2026-01-15'),
        excludedFromStats: false,
        excludedReason: null,
      },
      {
        role: 'operational' as const,
        isme: null,
        scoresByPillar: null,
        completedAt: new Date('2026-01-05'),
        excludedFromStats: true,
        excludedReason: 'insufficient_tenure',
      },
      {
        role: 'middleManagement' as const,
        isme: null,
        scoresByPillar: null,
        completedAt: new Date('2026-01-01'),
        excludedFromStats: true,
        excludedReason: 'insufficient_tenure',
      },
    ];

    const mockPillarAverages = { p1: 90, p2: 80, p3: 85, p4: 75, p5: 88, p6: 82 };

    vi.mocked(getCompanyForPartner).mockResolvedValueOnce(mockCompany);
    vi.mocked(listAnonymousAssessmentsForCompany).mockResolvedValueOnce(mockRows);
    vi.mocked(computePillarAverages).mockReturnValueOnce(mockPillarAverages);

    const mockLocals = {
      user: {
        uid: 'partner-1',
        role: 'socio' as const,
      },
    };

    const mockParams = { companyId: 'company-1' };

    const result = await load({
      locals: mockLocals,
      params: mockParams,
    } as any);

    if (!result) throw new Error('load returned void');

    const expectedExcludedCount = mockRows.filter((r) => r.excludedFromStats).length;
    expect(result.excludedCount).toBe(2);
    expect(result.excludedCount).toBe(expectedExcludedCount);
  });
});
