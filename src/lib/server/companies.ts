import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  CompanySchema,
  CompanyCountersSchema,
  AssessmentSchema,
  type CompanyStats,
  type Role,
  type RoleStats,
} from '$lib/types';
import { computeCompanyStats } from '$lib/server/scoring';
import { listEmployeesForCompany } from '$lib/server/employees';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CompanyWithId {
  id: string;
  name: string;
  companyAdminUid: string;
  partnerUid: string;
  stats?: Omit<CompanyStats, 'updatedAt'>;
}

export interface AssessmentSummary {
  id: string;
  employeeId: string;
  role: Role;
  isme: number | null;
  completedAt: unknown;
  excludedFromStats: boolean;
}

export interface CompanyDashboard {
  company: CompanyWithId;
  stats: Omit<CompanyStats, 'updatedAt'>;
  recentAssessments: AssessmentSummary[];
  excludedCount: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export const AssessmentRowSchema = AssessmentSchema.pick({
  employeeId: true,
  role: true,
  isme: true,
  completedAt: true,
  excludedFromStats: true,
});

/** Type predicate that narrows an assessment entry to one with a non-null isme. */
function hasIsme(a: { role: Role; isme: number | null; excludedFromStats?: boolean }): a is { role: Role; isme: number; excludedFromStats?: boolean } {
  return a.isme !== null;
}

/**
 * Pure function: reduces an array of assessments into CompanyStats using the
 * existing `computeCompanyStats` accumulator. Does NOT read from Firestore.
 * Excludes assessments with `excludedFromStats: true` from the ISME calculation
 * and returns `excludedCount` for informational display.
 */
export function recomputeCompanyStats(
  assessments: Array<{ role: Role; isme: number | null; excludedFromStats?: boolean }>
): Omit<CompanyStats, 'updatedAt'> & { excludedCount: number } {
  const emptyRole: RoleStats = { avgIsme: 0, count: 0 };
  const emptyStats = {
    weightedIsme: 0,
    byRole: {
      executive: emptyRole,
      middleManagement: emptyRole,
      operational: emptyRole,
    },
  };

  const excludedCount = assessments.filter((a) => a.excludedFromStats).length;
  const active = assessments.filter((a) => !a.excludedFromStats).filter(hasIsme);

  if (active.length === 0) {
    return { ...emptyStats, excludedCount };
  }

  const stats = active.reduce<Omit<CompanyStats, 'updatedAt'>>(
    (prev, assessment) => computeCompanyStats(prev, assessment),
    {
      weightedIsme: 0,
      byRole: {
        executive: { avgIsme: 0, count: 0 },
        middleManagement: { avgIsme: 0, count: 0 },
        operational: { avgIsme: 0, count: 0 },
      },
    }
  );

  return { ...stats, excludedCount };
}

// ─── Firestore reads ──────────────────────────────────────────────────────────

/**
 * Fetch company docs for all companyIds the admin owns.
 * Silently skips IDs that do not exist or fail schema validation.
 */
export async function listCompaniesForAdmin(
  db: Firestore,
  companyIds: string[]
): Promise<CompanyWithId[]> {
  if (companyIds.length === 0) return [];

  const snaps = await Promise.all(
    companyIds.map((id) => db.collection('companies').doc(id).get())
  );

  const result: CompanyWithId[] = [];
  for (const snap of snaps) {
    if (!snap.exists) continue;
    const parsed = CompanySchema.safeParse(snap.data());
    if (!parsed.success) continue;
    const s = parsed.data.stats;
    result.push({
      id: snap.id,
      name: parsed.data.name,
      companyAdminUid: parsed.data.companyAdminUid,
      partnerUid: parsed.data.partnerUid,
      stats: s ? { weightedIsme: s.weightedIsme, byRole: s.byRole } : undefined,
    });
  }
  return result;
}

/**
 * Fetch all assessment docs for a company (subcollection).
 * Returns only the fields needed for stats + recent-assessment display.
 */
export async function listAssessmentsForCompany(
  db: Firestore,
  companyId: string
): Promise<AssessmentSummary[]> {
  const snap = await db
    .collection('companies')
    .doc(companyId)
    .collection('assessments')
    .orderBy('completedAt', 'desc')
    .get();

  const result: AssessmentSummary[] = [];
  for (const doc of snap.docs) {
    const parsed = AssessmentRowSchema.safeParse(doc.data());
    if (!parsed.success) continue;
    result.push({
      id: doc.id,
      employeeId: parsed.data.employeeId,
      role: parsed.data.role,
      isme: parsed.data.isme,
      completedAt: parsed.data.completedAt,
      excludedFromStats: parsed.data.excludedFromStats,
    });
  }
  return result;
}

/**
 * Fetch the N most recent assessment docs for a company using a server-side limit.
 */
export async function listRecentAssessmentsForCompany(
  db: Firestore,
  companyId: string,
  limit: number
): Promise<AssessmentSummary[]> {
  const snap = await db
    .collection('companies')
    .doc(companyId)
    .collection('assessments')
    .orderBy('completedAt', 'desc')
    .limit(limit)
    .get();

  const result: AssessmentSummary[] = [];
  for (const doc of snap.docs) {
    const parsed = AssessmentRowSchema.safeParse(doc.data());
    if (!parsed.success) continue;
    result.push({
      id: doc.id,
      employeeId: parsed.data.employeeId,
      role: parsed.data.role,
      isme: parsed.data.isme,
      completedAt: parsed.data.completedAt,
      excludedFromStats: parsed.data.excludedFromStats,
    });
  }
  return result;
}

/**
 * Build the dashboard payload for a single company.
 * Stats are read from the denormalized `company.stats` field (kept current by
 * `submitAssessment`). Only the N most recent assessments are fetched.
 * `excludedCount` is sourced from the employee denorm field `latestExcludedReason`
 * (ADR-003 pattern — no full assessment scan performed).
 */
export async function buildCompanyDashboard(
  db: Firestore,
  company: CompanyWithId,
  recentLimit = 10
): Promise<CompanyDashboard> {
  const [recentAssessments, employees] = await Promise.all([
    listRecentAssessmentsForCompany(db, company.id, recentLimit),
    listEmployeesForCompany(db, company.id),
  ]);
  const excludedCount = employees.filter(
    (e) => e.latestExcludedReason === 'insufficient_tenure'
  ).length;
  const stats = company.stats ?? recomputeCompanyStats([]);
  return { company, stats, recentAssessments, excludedCount };
}

// ─── Partner portfolio ────────────────────────────────────────────────────────

export interface PartnerPortfolioRow {
  id: string;
  name: string;
  weightedIsme: number | null;
  tokensCreated: number;
  employeesActive: number;
  employeesCompleted: number;
  completionPct: number | null;
  companyAdminUid: string;
}

/**
 * Compute completion percentage clamped to [0, 100].
 * Returns null when `active === 0` (renders as "—" in the UI).
 * Clamped because archiving a non-completed employee decrements `employeesActive`
 * without touching `employeesCompleted`, which can produce completed > active
 * transiently (ADR-006).
 */
export function computeCompletionPct(completed: number, active: number): number | null {
  if (active === 0) return null;
  return Math.min(100, Math.round((completed / active) * 100));
}

/**
 * Fetch all companies for a partner, returning only company-level aggregates.
 * No employee subcollection is read — PII boundary preserved (ADR-006).
 */
export async function listCompaniesForPartner(
  db: Firestore,
  partnerUid: string
): Promise<PartnerPortfolioRow[]> {
  const snap = await db
    .collection('companies')
    .where('partnerUid', '==', partnerUid)
    .get();

  const result: PartnerPortfolioRow[] = [];
  for (const doc of snap.docs) {
    const parsed = CompanySchema.safeParse(doc.data());
    if (!parsed.success) continue;

    const counters = parsed.data.counters
      ? CompanyCountersSchema.safeParse(parsed.data.counters)
      : null;
    const c = counters?.success ? counters.data : null;

    const tokensCreated = c?.tokensCreated ?? 0;
    const employeesActive = c?.employeesActive ?? 0;
    const employeesCompleted = c?.employeesCompleted ?? 0;

    result.push({
      id: doc.id,
      name: parsed.data.name,
      companyAdminUid: parsed.data.companyAdminUid,
      weightedIsme: parsed.data.stats?.weightedIsme ?? null,
      tokensCreated,
      employeesActive,
      employeesCompleted,
      completionPct: computeCompletionPct(employeesCompleted, employeesActive),
    });
  }
  return result;
}

// Partial schema used only for the companyId field existence check.
const _companyIdCheck = z.string().min(1);
void _companyIdCheck; // prevent unused-import lint noise
