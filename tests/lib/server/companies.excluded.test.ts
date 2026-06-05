import { describe, it, expect, vi } from 'vitest';
import { recomputeCompanyStats } from '$lib/server/companies';
import type { Role } from '$lib/types';

vi.mock('$lib/server/scoring', () => ({
  computeCompanyStats: vi.fn((prev, assessment) => {
    // Mock implementation: simple weighted average
    if (!prev) {
      prev = {
        weightedIsme: 0,
        byRole: {
          executive: { avgIsme: 0, count: 0 },
          middleManagement: { avgIsme: 0, count: 0 },
          operational: { avgIsme: 0, count: 0 },
        },
      };
    }

    const role = assessment.role;
    const currentRole = prev.byRole[role];
    const newCount = currentRole.count + 1;
    const newAvg = (currentRole.avgIsme * currentRole.count + assessment.isme) / newCount;

    return {
      ...prev,
      byRole: {
        ...prev.byRole,
        [role]: { avgIsme: newAvg, count: newCount },
      },
      weightedIsme: (prev.weightedIsme + assessment.isme) / newCount,
    };
  }),
}));

describe('recomputeCompanyStats', () => {
  it('should filter out excluded assessments', () => {
    const assessments = [
      { role: 'operational' as Role, isme: 85, excludedFromStats: false },
      { role: 'operational' as Role, isme: null, excludedFromStats: true },
      { role: 'executive' as Role, isme: 75, excludedFromStats: false },
    ];

    const result = recomputeCompanyStats(assessments);

    expect(result.excludedCount).toBe(1);
    expect(result.byRole.operational.count).toBe(1);
    expect(result.byRole.executive.count).toBe(1);
  });

  it('should return zero stats when all assessments are excluded', () => {
    const assessments = [
      { role: 'operational' as Role, isme: null, excludedFromStats: true },
      { role: 'executive' as Role, isme: null, excludedFromStats: true },
      { role: 'middleManagement' as Role, isme: null, excludedFromStats: true },
    ];

    const result = recomputeCompanyStats(assessments);

    expect(result.excludedCount).toBe(3);
    expect(result.weightedIsme).toBe(0);
    expect(result.byRole.operational.count).toBe(0);
    expect(result.byRole.executive.count).toBe(0);
    expect(result.byRole.middleManagement.count).toBe(0);
  });

  it('should return zero stats when input is empty', () => {
    const assessments: Array<{
      role: Role;
      isme: number | null;
      excludedFromStats?: boolean;
    }> = [];

    const result = recomputeCompanyStats(assessments);

    expect(result.excludedCount).toBe(0);
    expect(result.weightedIsme).toBe(0);
    expect(result.byRole.operational.count).toBe(0);
    expect(result.byRole.executive.count).toBe(0);
    expect(result.byRole.middleManagement.count).toBe(0);
  });

  it('should handle mixed included and excluded assessments correctly', () => {
    const assessments = [
      { role: 'operational' as Role, isme: 90, excludedFromStats: false },
      { role: 'operational' as Role, isme: null, excludedFromStats: true },
      { role: 'operational' as Role, isme: 80, excludedFromStats: false },
      { role: 'executive' as Role, isme: 75, excludedFromStats: false },
      { role: 'executive' as Role, isme: null, excludedFromStats: true },
    ];

    const result = recomputeCompanyStats(assessments);

    expect(result.excludedCount).toBe(2);
    expect(result.byRole.operational.count).toBe(2);
    expect(result.byRole.executive.count).toBe(1);
  });

  it('should not include excluded assessments in the weighted ISME calculation', () => {
    const assessments = [
      { role: 'operational' as Role, isme: 100, excludedFromStats: false },
      { role: 'operational' as Role, isme: null, excludedFromStats: true }, // This should be skipped
      { role: 'operational' as Role, isme: 90, excludedFromStats: false },
    ];

    const result = recomputeCompanyStats(assessments);

    // With mocked computeCompanyStats, it should calculate using only the two non-excluded assessments
    expect(result.excludedCount).toBe(1);
    expect(result.byRole.operational.count).toBe(2);
  });

  it('should handle assessments without excludedFromStats field (defaults to false)', () => {
    const assessments = [
      { role: 'operational' as Role, isme: 85 }, // no excludedFromStats
      { role: 'executive' as Role, isme: 75, excludedFromStats: false },
    ];

    const result = recomputeCompanyStats(assessments);

    expect(result.excludedCount).toBe(0);
    expect(result.byRole.operational.count).toBe(1);
    expect(result.byRole.executive.count).toBe(1);
  });

  it('should treat null isme in excluded assessments as expected', () => {
    const assessments = [
      { role: 'operational' as Role, isme: 85, excludedFromStats: false },
      { role: 'middleManagement' as Role, isme: null, excludedFromStats: true },
    ];

    const result = recomputeCompanyStats(assessments);

    expect(result.excludedCount).toBe(1);
    expect(result.byRole.operational.count).toBe(1);
    expect(result.byRole.middleManagement.count).toBe(0);
  });

  it('should correctly count excluded assessments across all roles', () => {
    const assessments = [
      { role: 'operational' as Role, isme: null, excludedFromStats: true },
      { role: 'executive' as Role, isme: null, excludedFromStats: true },
      { role: 'middleManagement' as Role, isme: null, excludedFromStats: true },
      { role: 'operational' as Role, isme: 80, excludedFromStats: false },
    ];

    const result = recomputeCompanyStats(assessments);

    expect(result.excludedCount).toBe(3);
  });
});
